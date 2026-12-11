import { createModuleApi } from '@modviddl/sdk';
import { installFacebook } from './integration';

if (window.top === window) installFacebook(window, createModuleApi('facebook'));
