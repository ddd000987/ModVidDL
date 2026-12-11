import { createModuleApi } from '@modviddl/sdk';
import { installThreads } from './integration';

if (window.top === window) installThreads(window, createModuleApi('threads'));
