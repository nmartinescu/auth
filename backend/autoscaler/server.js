/**
 * Autoscaler Service - Standalone service for managing worker auto-scaling
 * Exposes HTTP API for monitoring and manual scaling control
 */

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import Autoscaler from './Autoscaler.js';
import scalingConfig from './config.js';

dotenv.config();

const app = express();
const PORT = process.env.AUTOSCALER_PORT || 3010;

// Middleware
app.use(helmet());
app.use(cors());
app.use(express.json());

// Initialize autoscaler
const autoscaler = new Autoscaler(scalingConfig);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    service: 'autoscaler',
    uptime: process.uptime()
  });
});

/**
 * GET /api/autoscaler/status
 * Get status of all services and their instances
 */
app.get('/api/autoscaler/status', async (req, res) => {
  try {
    const status = await autoscaler.getStatus();
    res.json({
      success: true,
      data: status,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error getting status:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * GET /api/autoscaler/status/:service
 * Get status of a specific service
 */
app.get('/api/autoscaler/status/:service', async (req, res) => {
  try {
    const { service } = req.params;
    const status = await autoscaler.getStatus();
    
    if (!status[service]) {
      return res.status(404).json({
        success: false,
        error: `Service "${service}" not found`
      });
    }

    res.json({
      success: true,
      data: status[service],
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error getting service status:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * POST /api/autoscaler/scale
 * Manual scaling endpoint
 * Body: { service: string, action: 'up' | 'down' }
 */
app.post('/api/autoscaler/scale', async (req, res) => {
  try {
    const { service, action } = req.body;

    if (!service || !action) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: service, action'
      });
    }

    if (!['up', 'down'].includes(action)) {
      return res.status(400).json({
        success: false,
        error: 'Action must be "up" or "down"'
      });
    }

    const result = await autoscaler.manualScale(service, action);

    res.json({
      success: result,
      message: result 
        ? `Successfully scaled ${action} ${service}`
        : `Failed to scale ${action} ${service}`,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error in manual scale:', error);
    res.status(400).json({
      success: false,
      error: error.message
    });
  }
});

/**
 * GET /api/autoscaler/config
 * Get current autoscaling configuration
 */
app.get('/api/autoscaler/config', (req, res) => {
  res.json({
    success: true,
    data: scalingConfig
  });
});

/**
 * Error handling middleware
 */
app.use((err, req, res, next) => {
  console.error('Error:', err);
  res.status(500).json({
    success: false,
    error: 'Internal server error',
    message: err.message
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: 'Route not found'
  });
});

/**
 * Start server and autoscaler
 */
async function start() {
  try {
    // Initialize autoscaler
    await autoscaler.initialize();
    
    // Start autoscaler monitoring
    await autoscaler.start();
    
    // Start HTTP server
    app.listen(PORT, () => {
      console.log(`Autoscaler service running on port ${PORT}`);
      console.log('Endpoints:');
      console.log(`  GET  http://localhost:${PORT}/health`);
      console.log(`  GET  http://localhost:${PORT}/api/autoscaler/status`);
      console.log(`  GET  http://localhost:${PORT}/api/autoscaler/status/:service`);
      console.log(`  POST http://localhost:${PORT}/api/autoscaler/scale`);
      console.log(`  GET  http://localhost:${PORT}/api/autoscaler/config`);
    });
  } catch (error) {
    console.error('Failed to start autoscaler:', error);
    process.exit(1);
  }
}

/**
 * Graceful shutdown
 */
process.on('SIGINT', async () => {
  console.log('Shutting down autoscaler...');
  await autoscaler.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('Shutting down autoscaler (SIGTERM)...');
  await autoscaler.stop();
  process.exit(0);
});

// Start the server
start();

export default autoscaler;
