/**
 * Rate Limiting Middleware using express-rate-limit
 * Simple rate limiting for different endpoints.
 */

import rateLimit from 'express-rate-limit';

const RATE_LIMIT_ENABLED = process.env.DISABLE_RATE_LIMITING !== 'true';

/**
 * Creates a rate limiting middleware
 * @param {number} maxRequests - Maximum number of requests allowed
 * @param {number} windowMs - Time window in milliseconds (default: 60000 = 1 minute)
 * @returns {Function} Express middleware
 */
export function createRateLimiter(maxRequests, windowMs = 60000) {
    return rateLimit({
        windowMs,
        max: maxRequests,
        statusCode: 429,
        standardHeaders: false,
        legacyHeaders: false,
        skip: (req, res) => !RATE_LIMIT_ENABLED,
        keyGenerator: (req, res) => {
            // Generate key based on IP address
            return (
                req.headers['x-forwarded-for']?.split(',')[0].trim() ||
                req.headers['x-client-ip'] ||
                req.connection.remoteAddress ||
                req.socket.remoteAddress ||
                'unknown'
            );
        },
        handler: (req, res) => {
            res.status(429).json({
                success: false,
                message: 'Too many requests, please try again later'
            });
        }
    });
}

/**
 * Rate limiters for different endpoints
 */

// 10 requests per minute for simulations
export const simulationRateLimiter = createRateLimiter(10, 60000);

// 3 requests per minute for test generation
export const testGenerationRateLimiter = createRateLimiter(3, 60000);

// 3 requests per minute for login
export const loginRateLimiter = createRateLimiter(3, 60000);

// 3 requests per minute for registration
export const registrationRateLimiter = createRateLimiter(3, 60000);

/**
 * Get rate limiting status
 */
export function isRateLimitingEnabled() {
    return RATE_LIMIT_ENABLED;
}
