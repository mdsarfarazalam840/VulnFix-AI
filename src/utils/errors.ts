export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;

  constructor(
    message: string,
    statusCode: number = 500,
    code: string = 'INTERNAL_ERROR',
    isOperational: boolean = true
  ) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = isOperational;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string, id?: string) {
    const message = id
      ? `${resource} with ID '${id}' not found`
      : `${resource} not found`;
    super(message, 404, 'NOT_FOUND');
  }
}

export class AuthError extends AppError {
  constructor(message: string = 'Authentication required') {
    super(message, 401, 'AUTH_ERROR');
  }
}

export class ForbiddenError extends AppError {
  constructor(message: string = 'Access denied') {
    super(message, 403, 'FORBIDDEN');
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(message, 400, 'VALIDATION_ERROR');
  }
}

export class ScanError extends AppError {
  constructor(message: string, public readonly scanner?: string) {
    super(message, 500, 'SCAN_ERROR');
  }
}

export class PatchError extends AppError {
  constructor(message: string) {
    super(message, 500, 'PATCH_ERROR');
  }
}

export class GitHubError extends AppError {
  constructor(message: string) {
    super(message, 502, 'GITHUB_ERROR');
  }
}

export class QueueError extends AppError {
  constructor(message: string) {
    super(message, 500, 'QUEUE_ERROR');
  }
}
