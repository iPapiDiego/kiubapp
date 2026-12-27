import { describe, expect, test } from 'bun:test';
import corpus from '../fixtures/link-extraction.json';
import { firstLink } from '../../src/scripts/link-preview-logic';

// El mismo corpus lo lee Go (sidecar/internal/linkpreview/extraction_test.go).
describe('firstLink y el corpus compartido', () => {
  for (const { text, url } of corpus) {
    test(JSON.stringify(text), () => expect(firstLink(text)).toBe(url));
  }
});
