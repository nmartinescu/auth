/**
 * Autoscaler Configuration
 * Defines thresholds and scaling policies for worker services
 */

export const scalingConfig = {
  // Service-specific configurations
  services: {
    'cpu-service': {
      queues: ['cpu-scheduling', 'cpu-test'],
      minInstances: 1,
      maxInstances: 5,
      port: 3001,
      imageName: 'auth-cpu-service:latest',
      // Rule-based scaling: queue depth -> instance count
      scalingRules: [
        { queueDepth: 0, instances: 1 },      // 0-49 messages -> 1 instance
        { queueDepth: 50, instances: 2 },     // 50-99 messages -> 2 instances
        { queueDepth: 100, instances: 3 },    // 100-149 messages -> 3 instances
        { queueDepth: 150, instances: 4 },    // 150-199 messages -> 4 instances
        { queueDepth: 200, instances: 5 }     // 200+ messages -> 5 instances
      ],
      cooldownPeriod: 10000                   // 10 seconds between scaling operations
    },
    'disk-service': {
      queues: ['disk-scheduling', 'disk-test'],
      minInstances: 1,
      maxInstances: 5,
      port: 3002,
      imageName: 'auth-disk-service:latest',
      scalingRules: [
        { queueDepth: 0, instances: 1 },
        { queueDepth: 50, instances: 2 },
        { queueDepth: 100, instances: 3 },
        { queueDepth: 150, instances: 4 },
        { queueDepth: 200, instances: 5 }
      ],
      cooldownPeriod: 10000
    },
    'memory-service': {
      queues: ['memory-management', 'memory-test'],
      minInstances: 1,
      maxInstances: 5,
      port: 3003,
      imageName: 'auth-memory-service:latest',
      scalingRules: [
        { queueDepth: 0, instances: 1 },
        { queueDepth: 50, instances: 2 },
        { queueDepth: 100, instances: 3 },
        { queueDepth: 150, instances: 4 },
        { queueDepth: 200, instances: 5 }
      ],
      cooldownPeriod: 10000
    }
  },

  // Monitoring configuration
  monitoring: {
    checkInterval: 5000,          // Check queue depth every 5 seconds
    metricsRetention: 300000,     // Keep metrics for 5 minutes
    enableDetailedLogging: true
  },

  // Docker configuration
  docker: {
    network: 'app-network',
    imagePath: './'               // Path to Dockerfile.dev relative to service
  }
};

export default scalingConfig;
