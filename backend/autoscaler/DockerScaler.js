/**
 * DockerScaler - Manages Docker container scaling operations
 * Handles starting, stopping, and tracking container instances
 */

import Docker from 'dockerode';
import fs from 'fs';
import path from 'path';

class DockerScaler {
  constructor(config) {
    this.docker = new Docker({ socketPath: '/var/run/docker.sock' });
    this.config = config;
    this.serviceInstances = new Map();
    this.scalingInProgress = new Map();
  }

  /**
   * Initialize service tracking
   */
  initializeService(serviceName, config) {
    this.serviceInstances.set(serviceName, []);
    this.scalingInProgress.set(serviceName, false);
    console.log(`Initialized tracking for service: ${serviceName}`);
  }

  /**
   * Get all running instances of a service
   */
  async getRunningInstances(serviceName) {
    try {
      const containers = await this.docker.listContainers({ all: true });
      
      // Filter containers that match the service name pattern and are running
      const serviceContainers = containers.filter(container => {
        const names = container.Names || [];
        return names.some(name => name.includes(serviceName)) && container.State === 'running';
      });

      return serviceContainers;
    } catch (error) {
      console.error(`Error getting running instances for ${serviceName}:`, error);
      return [];
    }
  }

  /**
   * Get all instances of a service (running and stopped)
   */
  async getAllInstances(serviceName) {
    try {
      const containers = await this.docker.listContainers({ all: true });
      
      // Filter containers that match the service name pattern
      const serviceContainers = containers.filter(container => {
        const names = container.Names || [];
        return names.some(name => name.includes(serviceName));
      });

      return serviceContainers;
    } catch (error) {
      console.error(`Error getting all instances for ${serviceName}:`, error);
      return [];
    }
  }

  /**
   * Clean up stuck/stopped containers that may be holding ports
   */
  async _cleanupStuckContainers(serviceName) {
    try {
      const containers = await this.docker.listContainers({ all: true });
      
      const stuckContainers = containers.filter(c => {
        const names = c.Names || [];
        // Remove containers that are: created (never started), exited, dead, etc. - anything not running
        return names.some(name => name.includes(serviceName)) && (c.State !== 'running' && c.Status !== 'Up');
      });

      for (const container of stuckContainers) {
        try {
          const dockerContainer = this.docker.getContainer(container.Id);
          console.log(`Cleaning up stuck container: ${container.Names[0]} (state: ${container.State}, status: ${container.Status})`);
          
          // Try to stop it first if it's running
          if (container.State === 'running') {
            await dockerContainer.stop({ t: 5 });
          }
          
          // Remove the container
          await dockerContainer.remove({ force: true });
          console.log(`Successfully removed stuck container: ${container.Names[0]}`);
        } catch (error) {
          console.warn(`Failed to remove stuck container ${container.Names[0]}: ${error.message}`);
        }
      }
    } catch (error) {
      console.error(`Error cleaning up stuck containers for ${serviceName}:`, error);
    }
  }

  /**
   * Find the actual network name (docker-compose prefixes with project name)
   */
  async findNetwork(networkName) {
    try {
      const networks = await this.docker.listNetworks();
      // Look for exact match first, then fallback to partial match
      let network = networks.find(n => n.Name === networkName);
      if (!network) {
        network = networks.find(n => n.Name.endsWith('_' + networkName) || n.Name.includes(networkName));
      }
      return network ? network.Name : networkName;
    } catch (error) {
      console.error(`Error finding network ${networkName}:`, error);
      return networkName;
    }
  }

  /**
   * Scale up - spawn a new worker instance
   */
  async scaleUp(serviceName, config) {
    // Prevent concurrent scaling operations
    if (this.scalingInProgress.get(serviceName)) {
      console.log(`Scale operation already in progress for ${serviceName}`);
      return false;
    }

    this.scalingInProgress.set(serviceName, true);

    try {
      // Clean up any stuck/stopped containers first
      await this._cleanupStuckContainers(serviceName);

      const allInstances = await this.getAllInstances(serviceName);
      const maxInstanceNumber = allInstances.length > 0 
        ? Math.max(...allInstances.map(c => {
            // Match both old format (service_2) and new format (service-worker-2)
            const match = c.Names[0].match(/[_-](\d+)$/) || c.Names[0].match(/worker-(\d+)$/);
            return match ? parseInt(match[1]) : 0;
          }))
        : 0;

      const runningInstances = await this.getRunningInstances(serviceName);
      const currentRunningCount = runningInstances.length;

      if (currentRunningCount >= config.maxInstances) {
        console.log(`${serviceName} already at max instances (${config.maxInstances})`);
        return false;
      }

      // Use the next instance number
      const instanceNumber = maxInstanceNumber + 1;
      const newContainerName = `${serviceName}-worker-${instanceNumber}`;

      console.log(`Scaling up ${serviceName} - Creating instance ${instanceNumber}`);

      // Find the actual network name
      const actualNetworkName = await this.findNetwork(this.config.docker.network);

      // Create and start new container
      const container = await this.docker.createContainer({
        Image: config.imageName || serviceName,
        name: newContainerName,
        Env: this._getEnvironmentVariables(serviceName, instanceNumber),
        // Don't expose ports for scaled instances - they communicate via RabbitMQ internally
        HostConfig: {
          NetworkMode: actualNetworkName,
          RestartPolicy: {
            Name: 'unless-stopped',
            MaximumRetryCount: 0
          }
        },
        Labels: {
          'service': serviceName,
          'instance': String(instanceNumber),
          'managed_by': 'autoscaler'
        }
      });

      await container.start();
      console.log(`Successfully scaled up ${serviceName} to instance ${instanceNumber}`);

      return true;
    } catch (error) {
      console.error(`Error scaling up ${serviceName}:`, error);
      return false;
    } finally {
      this.scalingInProgress.set(serviceName, false);
    }
  }

  /**
   * Scale down - remove an unused worker instance
   */
  async scaleDown(serviceName, config) {
    if (this.scalingInProgress.get(serviceName)) {
      console.log(`Scale operation already in progress for ${serviceName}`);
      return false;
    }

    this.scalingInProgress.set(serviceName, true);

    try {
      const instances = await this.getRunningInstances(serviceName);
      
      if (instances.length <= config.minInstances) {
        console.log(`${serviceName} already at minimum instances (${config.minInstances})`);
        return false;
      }

      // Remove the most recently created instance (highest instance number)
      const toRemove = instances[instances.length - 1];
      const container = this.docker.getContainer(toRemove.Id);

      console.log(`Scaling down ${serviceName} - Stopping container ${toRemove.Names[0]}`);

      // Stop the container with a timeout
      await container.stop({ t: 30 });
      
      // Remove the container
      await container.remove();
      
      console.log(`Successfully scaled down ${serviceName}`);
      return true;
    } catch (error) {
      console.error(`Error scaling down ${serviceName}:`, error);
      return false;
    } finally {
      this.scalingInProgress.set(serviceName, false);
    }
  }

  /**
   * Get environment variables for a new instance
   */
  _getEnvironmentVariables(serviceName, instanceNumber) {
    const baseEnv = process.env;
    
    const serviceEnv = {
      NODE_ENV: baseEnv.NODE_ENV || 'development',
      RABBITMQ_URL: baseEnv.RABBITMQ_URL || 'amqp://admin:admin@rabbitmq:5672',
      SERVICE_NAME: serviceName,
      INSTANCE_NUMBER: String(instanceNumber),
      PORT: String(this.config.services[serviceName].port)
    };

    // Add service-specific environment variables
    if (serviceName === 'cpu-service') {
      serviceEnv.CPU_SERVICE_PORT = String(this.config.services[serviceName].port);
    } else if (serviceName === 'disk-service') {
      serviceEnv.DISK_SERVICE_PORT = String(this.config.services[serviceName].port);
    } else if (serviceName === 'memory-service') {
      serviceEnv.MEMORY_SERVICE_PORT = String(this.config.services[serviceName].port);
    }

    return Object.entries(serviceEnv).map(([key, value]) => `${key}=${value}`);
  }

  /**
   * Get current instance count
   */
  async getInstanceCount(serviceName) {
    try {
      const instances = await this.getRunningInstances(serviceName);
      return instances.length;
    } catch (error) {
      console.error(`Error getting instance count for ${serviceName}:`, error);
      return 0;
    }
  }

  /**
   * Get detailed status of all instances for a service
   */
  async getServiceStatus(serviceName) {
    try {
      const instances = await this.getRunningInstances(serviceName);
      
      const status = await Promise.all(
        instances.map(async (instance) => {
          try {
            const container = this.docker.getContainer(instance.Id);
            const info = await container.inspect();
            
            return {
              id: instance.Id,
              name: instance.Names[0],
              state: info.State.Running ? 'running' : 'stopped',
              memory: instance.MemoryLimit,
              createdAt: instance.Created
            };
          } catch (error) {
            return {
              id: instance.Id,
              name: instance.Names[0],
              state: 'error',
              error: error.message
            };
          }
        })
      );

      return {
        service: serviceName,
        totalInstances: instances.length,
        instances: status
      };
    } catch (error) {
      console.error(`Error getting service status for ${serviceName}:`, error);
      return {
        service: serviceName,
        totalInstances: 0,
        instances: [],
        error: error.message
      };
    }
  }
}

export default DockerScaler;
