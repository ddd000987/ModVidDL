import { createModuleApi } from '@modviddl/sdk';
import { installYouTube } from './integration';

if (window.top === window) installYouTube(window, createModuleApi('youtube'));
