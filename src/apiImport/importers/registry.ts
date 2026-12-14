import { openApiImporter, swaggerImporter } from './openapi';
import { postmanImporter } from './postman';
import type { ApiSpecImporter } from './types';

/** Every supported format. The order matters only if two could accept one document. */
export const IMPORTERS: readonly ApiSpecImporter[] = [openApiImporter, swaggerImporter, postmanImporter];
