import { eventHandler } from 'h3';

import { guardPage } from '../http/page-access';

export default eventHandler(guardPage);
