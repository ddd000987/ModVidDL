import { createModuleApi } from '@modviddl/sdk';
import { installReddit } from './integration';

if (window.top === window) installReddit(window, createModuleApi('reddit'));
