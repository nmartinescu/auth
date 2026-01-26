/**
 * Autoscaler - Main autoscaling orchestrator
 * Monitors queues and decides when to scale up/down worker instances
 */

import QueueMonitor from './QueueMonitor.js';
import DockerScaler from './DockerScaler.js';
import scalingConfig from './config.js';

class Autoscaler {
  constructor(config = scalingConfig) {
    this.config = config;
    this.queueMonitor = new QueueMonitor(process.env.RABBITMQ_URL || 'amqp://admin:admin@rabbitmq:5672');
    this.dockerScaler = new DockerScaler(config);
    this.monitoringInterval = null;
    this.lastScalingTime = new Map();
  }

  /**
   * Initialize autoscaler
   */
  async initialize() {
    try {
      console.log('Initializing Autoscaler...');
      
      // Connect to RabbitMQ
      await this.queueMonitor.connect();
      
      // Initialize service tracking in Docker
      for (const [serviceName, serviceConfig] of Object.entries(this.config.services)) {
        this.dockerScaler.initializeService(serviceName, serviceConfig);
        this.lastScalingTime.set(serviceName, 0);
      }
      
      console.log('Autoscaler initialized successfully');
    } catch (error) {
      console.error('Failed to initialize Autoscaler:', error);
      throw error;
    }
  }

  /**
   * Start monitoring queues and making scaling decisions
   */
  async start() {
    console.log('Starting autoscaler monitoring...');
    
    this.monitoringInterval = setInterval(async () => {
      await this.checkAndScale();
    }, this.config.monitoring.checkInterval);

    // Run first check immediately
    await this.checkAndScale();
  }

  /**
   * Stop monitoring
   */
  async stop() {
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
      this.monitoringInterval = null;
    }
    
    await this.queueMonitor.close();
    console.log('Autoscaler stopped');
  }

  /**
   * Check all services and make scaling decisions
   */
  async checkAndScale() {
    try {
      for (const [serviceName, serviceConfig] of Object.entries(this.config.services)) {
        await this.evaluateService(serviceName, serviceConfig);
      }
    } catch (error) {
      console.error('Error in checkAndScale:', error);
    }
  }

  /**
   * Evaluate a single service for scaling needs
   */
  async evaluateService(serviceName, serviceConfig) {
    try {
      // Get queue depth
      const totalDepth = await this.queueMonitor.getTotalQueueDepth(serviceConfig.queues);
      
      // Get current instance count
      let currentInstances = await this.dockerScaler.getInstanceCount(serviceName);
      
      // Record metrics
      this.queueMonitor.recordMetric(serviceName, totalDepth, currentInstances);

      if (this.config.monitoring.enableDetailedLogging) {
        console.log(`[${serviceName}] Queue depth: ${totalDepth}, Current instances: ${currentInstances}`);
      }

      // Determine desired instance count based on rules
      const desiredInstances = this._getDesiredInstances(serviceName, totalDepth, serviceConfig);

      // Check cooldown period
      const lastScaling = this.lastScalingTime.get(serviceName) || 0;
      const timeSinceLastScaling = Date.now() - lastScaling;
      const inCooldown = timeSinceLastScaling < serviceConfig.cooldownPeriod;

      if (inCooldown) {
        return;
      }

      // Scale up if needed
      while (currentInstances < desiredInstances && currentInstances < serviceConfig.maxInstances) {
        const success = await this.dockerScaler.scaleUp(serviceName, serviceConfig);
        if (success) {
          this.lastScalingTime.set(serviceName, Date.now());
          currentInstances++;
        } else {
          break;
        }
      }

      // Scale down if needed
      while (currentInstances > desiredInstances && currentInstances > serviceConfig.minInstances) {
        const success = await this.dockerScaler.scaleDown(serviceName, serviceConfig);
        if (success) {
          this.lastScalingTime.set(serviceName, Date.now());
          currentInstances--;
        } else {
          break;
        }
      }
    } catch (error) {
      console.error(`Error evaluating service ${serviceName}:`, error);
    }
  }

  /**
   * Determine desired instance count based on scaling rules
   */
  _getDesiredInstances(serviceName, queueDepth, serviceConfig) {
    const rules = serviceConfig.scalingRules;
    
    // Find the rule that applies to current queue depth
    let desired = serviceConfig.minInstances;
    for (const rule of rules) {
      if (queueDepth >= rule.queueDepth) {
        desired = rule.instances;
      } else {
        break;
      }
    }
    
    // Respect min/max bounds
    return Math.max(
      serviceConfig.minInstances,
      Math.min(desired, serviceConfig.maxInstances)
    );
  }

  /**
   * Get current status of all services
   */
  async getStatus() {
    const status = {};

    for (const serviceName of Object.keys(this.config.services)) {
      try {
        const queueStats = await this.queueMonitor.getQueueStats(
          this.config.services[serviceName].queues
        );
        const serviceStatus = await this.dockerScaler.getServiceStatus(serviceName);

        status[serviceName] = {
          ...serviceStatus,
          queues: queueStats,
          avgDepth: this.queueMonitor.getAverageDepth(serviceName)
        };
      } catch (error) {
        status[serviceName] = {
          error: error.message
        };
      }
    }

    return status;
  }

  /**
   * Manually trigger scaling for a specific service
   */
  async manualScale(serviceName, action) {
    const config = this.config.services[serviceName];
    
    if (!config) {
      throw new Error(`Unknown service: ${serviceName}`);
    }

    if (action === 'up') {
      return await this.dockerScaler.scaleUp(serviceName, config);
    } else if (action === 'down') {
      return await this.dockerScaler.scaleDown(serviceName, config);
    } else {
      throw new Error('Action must be "up" or "down"');
    }
  }
}

export default Autoscaler;
