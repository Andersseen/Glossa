import { eventHandler, sendWebResponse } from 'h3';

import { sendAuthBoundaryError } from '../../../../http/auth-http';
import { startSsoLink } from '../../../../http/sso-http';

export default eventHandler(async (event) => {
  try {
    await sendWebResponse(event, await startSsoLink(event));
    return;
  } catch (error) {
    return sendAuthBoundaryError(event, error);
  }
});
