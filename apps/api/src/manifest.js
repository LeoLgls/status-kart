// Manifeste lu par le hub, validé contre le schéma Manifest de integration-v1.yaml.
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';

// Le manifeste est un fichier JSON (apps/api/fsq-manifest.json). En production, PUBLIC_URL remplace
// l'url locale par l'adresse publique du jeu.
const file = JSON.parse(readFileSync(new URL('../fsq-manifest.json', import.meta.url), 'utf8'));
export const manifest = { ...file, url: process.env.PUBLIC_URL ?? file.url };

export function validateManifest(value = manifest) {
  const contract = parse(readFileSync(new URL('../../../contracts/integration-v1.yaml', import.meta.url), 'utf8'));
  const { example, ...schema } = contract.components.schemas.Manifest;
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  return validate(value) ? [] : validate.errors.map((e) => `${e.instancePath || '(racine)'} ${e.message}`);
}
