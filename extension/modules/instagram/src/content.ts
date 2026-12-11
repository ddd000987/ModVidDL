import { createModuleApi } from '@modviddl/sdk';
import { installInstagram } from './integration';

if (window.top === window) installInstagram(window, createModuleApi('instagram'));
