/**
 * QueueMonitor - Monitors RabbitMQ queue depths for scaling decisions
 * Provides queue statistics and metrics for autoscaling logic
 */

import amqp from 'amqplib';

class QueueMonitor {
  constructor(rabbitmqUrl) {
    this.rabbitmqUrl = rabbitmqUrl;
    this.connection = null;
    this.channel = null;
    this.queueMetrics = new Map();
    this.retryConfig = {
      maxRetries: 10,
      initialDelayMs: 1000,
      maxDelayMs: 30000,
      backoffMultiplier: 1.5
    };
  }

  /**
   * Connect to RabbitMQ with retry logic
   */
  async connect() {
    let retries = 0;
    let delayMs = this.retryConfig.initialDelayMs;

    while (retries < this.retryConfig.maxRetries) {
      try {
        console.log(`Connecting to RabbitMQ (attempt ${retries + 1}/${this.retryConfig.maxRetries})...`);
        this.connection = await amqp.connect(this.rabbitmqUrl);
        this.channel = await this.connection.createChannel();
        console.log('QueueMonitor connected to RabbitMQ');

        // Set up error handlers for reconnection
        this.connection.on('error', (err) => {
          console.error('RabbitMQ connection error:', err);
          this.channel = null;
          this.connection = null;
        });

        this.connection.on('close', () => {
          console.warn('RabbitMQ connection closed, attempting to reconnect...');
          this.channel = null;
          this.connection = null;
          this._reconnectWithDelay();
        });

        return; // Success
      } catch (error) {
        retries++;
        if (retries >= this.retryConfig.maxRetries) {
          console.error(`Failed to connect to RabbitMQ after ${this.retryConfig.maxRetries} attempts:`, error.message);
          throw error;
        }

        console.warn(`Connection attempt ${retries} failed: ${error.message}. Retrying in ${delayMs}ms...`);
        await new Promise(resolve => setTimeout(resolve, delayMs));

        // Exponential backoff with jitter
        delayMs = Math.min(
          delayMs * this.retryConfig.backoffMultiplier + Math.random() * 1000,
          this.retryConfig.maxDelayMs
        );
      }
    }
  }

  /**
   * Reconnect with delay
   */
  async _reconnectWithDelay() {
    await new Promise(resolve => setTimeout(resolve, 5000));
    try {
      await this.connect();
    } catch (error) {
      console.error('Reconnection failed:', error.message);
      this._reconnectWithDelay(); // Try again
    }
  }

  /**
   * Get the current depth (message count) of a queue
   */
  async getQueueDepth(queueName) {
    try {
      if (!this.channel) {
        await this.connect();
      }

      try {
        const queueInfo = await this.channel.checkQueue(queueName);
        return queueInfo.messageCount;
      } catch (error) {
        // If queue doesn't exist (404), declare it and return 0
        if (error.code === 404) {
          console.log(`Queue ${queueName} not found, declaring it...`);
          await this.declareQueue(queueName);
          return 0;
        }
        throw error;
      }
    } catch (error) {
      console.error(`Error getting queue depth for ${queueName}:`, error.message);
      return 0;
    }
  }

  /**
   * Get queue statistics for multiple queues
   */
  async getQueueStats(queueNames) {
    const stats = {};

    for (const queueName of queueNames) {
      const depth = await this.getQueueDepth(queueName);
      stats[queueName] = {
        depth,
        timestamp: Date.now()
      };
    }

    return stats;
  }

  /**
   * Get total depth across multiple queues
   */
  async getTotalQueueDepth(queueNames) {
    let totalDepth = 0;

    for (const queueName of queueNames) {
      const depth = await this.getQueueDepth(queueName);
      totalDepth += depth;
    }

    return totalDepth;
  }

  /**
   * Declare a queue (ensure it exists)
   */
  async declareQueue(queueName, options = {}) {
    try {
      if (!this.channel) {
        await this.connect();
      }

      await this.channel.assertQueue(queueName, {
        durable: true,
        ...options
      });

      console.log(`Queue ${queueName} declared successfully`);
    } catch (error) {
      console.error(`Error declaring queue ${queueName}:`, error);
      throw error;
    }
  }

  /**
   * Record metric for historical tracking
   */
  recordMetric(serviceName, depth, instanceCount) {
    if (!this.queueMetrics.has(serviceName)) {
      this.queueMetrics.set(serviceName, []);
    }

    const metrics = this.queueMetrics.get(serviceName);
    metrics.push({
      timestamp: Date.now(),
      depth,
      instanceCount
    });

    // Keep only recent metrics
    const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;
    this.queueMetrics.set(
      serviceName,
      metrics.filter(m => m.timestamp > twoHoursAgo)
    );
  }

  /**
   * Get average queue depth for a service over time
   */
  getAverageDepth(serviceName, windowMs = 300000) {
    const metrics = this.queueMetrics.get(serviceName) || [];
    const now = Date.now();
    const recentMetrics = metrics.filter(m => now - m.timestamp <= windowMs);

    if (recentMetrics.length === 0) return 0;

    const totalDepth = recentMetrics.reduce((sum, m) => sum + m.depth, 0);
    return Math.round(totalDepth / recentMetrics.length);
  }

  /**
   * Close connection
   */
  async close() {
    try {
      if (this.channel) await this.channel.close();
      if (this.connection) await this.connection.close();
      console.log('QueueMonitor connection closed');
    } catch (error) {
      console.error('Error closing QueueMonitor:', error);
    }
  }
}

export default QueueMonitor;
