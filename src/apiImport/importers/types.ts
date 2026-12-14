import type { ApiInventory } from '../types';

/**
 * One file format. To support another, implement this and add it to the registry; nothing else changes.
 * `read` must be pure: it takes the parsed document and never touches the network or storage.
 */
export interface ApiSpecImporter {
  accepts(document: unknown): boolean;
  read(document: unknown): ApiInventory;
}
