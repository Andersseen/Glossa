import { setResponseStatus, type H3Event } from 'h3';

import {
  DeployHookNotFoundError,
  isDeployHookServiceError,
} from '../services/deploy-hook.service';
import { sendProjectError, type ProjectErrorBody } from './project-http';

export function sendDeployHookError(
  event: H3Event,
  error: unknown,
): ProjectErrorBody {
  if (isDeployHookServiceError(error)) {
    setResponseStatus(
      event,
      error instanceof DeployHookNotFoundError ? 404 : 400,
    );
    return { error: { code: error.code, message: error.message } };
  }

  return sendProjectError(event, error);
}
