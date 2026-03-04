/**
 * API Key Authentication Middleware
 * Validates requests using X-API-Key header or Bearer token
 */
import { Request, Response, NextFunction } from 'express';
import * as fs from 'fs';
import { logger } from '../utils/logger';

const getApiKey = (): string => {
  const secretPath = process.env.API_KEY_FILE || '/run/secrets/api_key';
  if (fs.existsSync(secretPath)) {
    return fs.readFileSync(secretPath, 'utf-8').trim();
  }
  
  const envKey = process.env.API_KEY;
  if (envKey) {
    return envKey;
  }
  
  logger.warn('No API key configured - using default (NOT SECURE FOR PRODUCTION)');
  return 'default-dev-key';
};

export const apiKeyAuth = (req: Request, res: Response, next: NextFunction): void => {
  const expectedKey = getApiKey();
  
  const apiKey = req.headers['x-api-key'] as string;
  if (apiKey && apiKey === expectedKey) {
    next();
    return;
  }
  
  const authHeader = req.headers['authorization'] as string;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7);
    if (token === expectedKey) {
      next();
      return;
    }
  }
  
  logger.warn(`Unauthorized access attempt from ${req.ip}`);
  res.status(401).json({
    error: 'Unauthorized',
    message: 'Invalid or missing API key. Provide X-API-Key header or Bearer token.'
  });
};
