import amqp from 'amqplib';
import dotenv from 'dotenv';

dotenv.config();

class RabbitMQConnection {
    constructor() {
        this.connection = null;
        this.channel = null;
        this.url = process.env.RABBITMQ_URL || 'amqp://localhost';
        this.retryCount = 0;
        this.maxRetries = 5;
        this.retryDelay = 5000;
    }

    async connect() {
        while (!this.channel && this.retryCount < this.maxRetries) {
            try {
                console.log(`Connecting to RabbitMQ at: ${this.url} (attempt ${this.retryCount + 1}/${this.maxRetries})`);
                this.connection = await amqp.connect(this.url);
                this.channel = await this.connection.createChannel();
                this.retryCount = 0; // Reset on successful connection
                console.log('Successfully connected to RabbitMQ');

                this.connection.on('error', (err) => {
                    console.error('RabbitMQ connection error:', err);
                    this.channel = null;
                    this.retryCount++;
                    if (this.retryCount < this.maxRetries) {
                        setTimeout(() => this.connect(), this.retryDelay);
                    } else {
                        console.error('Max RabbitMQ connection retries exceeded. Exiting...');
                        process.exit(1);
                    }
                });

                this.connection.on('close', () => {
                    console.warn('RabbitMQ connection closed. Reconnecting...');
                    this.channel = null;
                    this.retryCount++;
                    if (this.retryCount < this.maxRetries) {
                        setTimeout(() => this.connect(), this.retryDelay);
                    } else {
                        console.error('Max RabbitMQ connection retries exceeded. Exiting...');
                        process.exit(1);
                    }
                });
                
            } catch (error) {
                console.error('Failed to connect to RabbitMQ:', error.message);
                this.channel = null;
                this.retryCount++;
                if (this.retryCount >= this.maxRetries) {
                    console.error('Max RabbitMQ connection retries exceeded. Exiting...');
                    process.exit(1);
                }
                await new Promise(r => setTimeout(r, this.retryDelay));
            }
        }

        if (this.retryCount >= this.maxRetries) {
            console.error('Failed to establish RabbitMQ connection. Exiting...');
            process.exit(1);
        }

        return this.channel;
    }

    async getChannel() {
        if (!this.channel) {
            await this.connect();
        }
        return this.channel;
    }

    async close() {
        try {
            if (this.channel) {
                await this.channel.close();
            }
            if (this.connection) {
                await this.connection.close();
            }
            console.log('RabbitMQ connection closed');
        } catch (error) {
            console.error('Error closing RabbitMQ connection:', error);
        }
    }
}

const rabbitMQConnection = new RabbitMQConnection();

export default rabbitMQConnection;
