import { createModuleApi } from '@modviddl/sdk';
import { installHanime1 } from './integration';

if (window.top === window) installHanime1(window, createModuleApi('hanime1'));
