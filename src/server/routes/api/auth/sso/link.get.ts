import { eventHandler } from 'h3';

import { sendAuthBoundaryError } from '../../../../http/auth-http';
import { readSsoLink } from '../../../../http/sso-http';

export default eventHandler(async (event) => {
  try {
    return await readSsoLink(event);
  } catch (error) {
    return sendAuthBoundaryError(event, error);
  }
});
