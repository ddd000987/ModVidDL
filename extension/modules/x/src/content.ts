import { createModuleApi } from '@modviddl/sdk';
import { installX } from './integration';

if (window.top === window) installX(window, createModuleApi('x'));
