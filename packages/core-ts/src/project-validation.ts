import schema from '../../../schema/project.schema.json';
import { fail, ok, type Result, type VcProject } from './types';

export type JsonSchema = {
  $defs?: Record<string, JsonSchema>;
  $ref?: string;
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  minLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  items?: JsonSchema;
  required?: string[];
  properties?: Record<string, JsonSchema>;
  additionalProperties?: boolean | JsonSchema;
};

function resolveRef(root: JsonSchema, node: JsonSchema): JsonSchema {
  if (!node.$ref) return node;
  const prefix = '#/$defs/';
  if (!node.$ref.startsWith(prefix)) throw new Error(`Unsupported $ref: ${node.$ref}`);
  const def = root.$defs?.[node.$ref.slice(prefix.length)];
  if (!def) throw new Error(`Missing $ref target: ${node.$ref}`);
  return def;
}

export function validateAgainstSchema(root: JsonSchema, rawSchema: JsonSchema, value: unknown, path = '$'): string[] {
  const schema = resolveRef(root, rawSchema);
  const errors: string[] = [];

  if (schema.const !== undefined && value !== schema.const) {
    errors.push(`${path}: expected const ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`);
    return errors;
  }

  if (schema.enum && !schema.enum.some((item) => item === value)) {
    errors.push(`${path}: value ${JSON.stringify(value)} not in enum ${JSON.stringify(schema.enum)}`);
    return errors;
  }

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = value === null
      ? 'null'
      : Array.isArray(value)
        ? 'array'
        : typeof value === 'number'
          ? (Number.isInteger(value) ? 'integer' : 'number')
          : typeof value;
    const matches = allowed.includes(actual) || (actual === 'integer' && allowed.includes('number'));
    if (!matches) {
      errors.push(`${path}: expected type ${allowed.join('|')}, got ${actual}`);
      return errors;
    }
  }

  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: string length ${value.length} < minLength ${schema.minLength}`);
    }
    if (schema.pattern !== undefined && !(new RegExp(schema.pattern).test(value))) {
      errors.push(`${path}: string ${JSON.stringify(value)} does not match pattern ${schema.pattern}`);
    }
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      errors.push(`${path}: non-finite number`);
    } else {
      if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) {
        errors.push('字段 ' + path + ' 必须大于 ' + schema.exclusiveMinimum);
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        errors.push(`${path}: ${value} < minimum ${schema.minimum}`);
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        errors.push(`${path}: ${value} > maximum ${schema.maximum}`);
      }
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${path}: length ${value.length} < minItems ${schema.minItems}`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push(`${path}: length ${value.length} > maxItems ${schema.maxItems}`);
    }
    if (schema.items) {
      value.forEach((item, idx) => {
        errors.push(...validateAgainstSchema(root, schema.items!, item, `${path}[${idx}]`));
      });
    }
  }

  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const reqKey of schema.required ?? []) {
      if (!Object.hasOwn(obj, reqKey) || obj[reqKey] === undefined) {
        errors.push(`${path}: missing required key "${reqKey}"`);
      }
    }
    for (const [key, val] of Object.entries(obj)) {
      if (val === undefined) continue;
      const propSchema = schema.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
      if (propSchema) {
        errors.push(...validateAgainstSchema(root, propSchema, val, `${path}.${key}`));
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}: unexpected additional property "${key}"`);
      } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        errors.push(...validateAgainstSchema(root, schema.additionalProperties, val, `${path}.${key}`));
      }
    }
  }

  return errors;
}

function orderedIdsError(order: string[], records: Record<string, { id: string }>, field: string): string | undefined {
  const unique = new Set(order);
  if (
    unique.size !== order.length ||
    Object.keys(records).length !== order.length ||
    order.some(id => !Object.hasOwn(records, id) || records[id].id !== id)
  ) {
    return field + ' 含重复、缺失、冗余或不一致的对象 ID';
  }
}

export function validateProject(raw: unknown): Result<VcProject> {
  const root = schema as JsonSchema;
  const [invalid] = validateAgainstSchema(root, root, raw);
  if (invalid) return fail({ code: 'validation_error', field: 'project', hint: '工程格式无效 · ' + invalid });
  const p = raw as VcProject;
  const errors = [
    orderedIdsError(p.voice_order, p.voices, 'voice_order'),
    orderedIdsError(p.clip_order, p.clips, 'clip_order'),
    orderedIdsError(p.track_order, p.tracks, 'track_order'),
    orderedIdsError(p.asset_order, p.assets, 'asset_order'),
    orderedIdsError(p.layer_order, p.layers, 'layer_order'),
    orderedIdsError(p.phonation_anchor_order, p.phonation_anchors, 'phonation_anchor_order'),
  ];
  for (const clip of Object.values(p.clips)) {
    errors.push(orderedIdsError(clip.syllable_order, clip.syllables, clip.id + '.syllable_order'));
    if (clip.annotation_controls) {
      errors.push(orderedIdsError(
        clip.annotation_controls.phonation_anchor_order,
        clip.annotation_controls.phonation_anchors,
        clip.id + '.annotation_controls.phonation_anchor_order',
      ));
      if (clip.annotation_controls.f0_pins?.some(pin => pin.end_smp <= pin.start_smp)) {
        errors.push(clip.id + '.annotation_controls.f0_pins 含无效区间 (end_smp <= start_smp)');
      }
    }
    if (clip.voice_id && !Object.hasOwn(p.voices, clip.voice_id)) errors.push(clip.id + ' 引用了缺失的音色');
    if (clip.asset_id && !Object.hasOwn(p.assets, clip.asset_id)) errors.push(clip.id + ' 引用了缺失的素材');
    if (clip.end_smp < clip.start_smp) errors.push(clip.id + ' 的终点早于起点');
    for (const syl of Object.values(clip.syllables)) {
      if (syl.end_smp <= syl.start_smp || syl.segments.some(seg => seg.end_smp <= seg.start_smp)) {
        errors.push(syl.id + ' 含无效的音节或音素区间');
      }
      if (syl.segments.length > 0 && (syl.nucleus_index < 0 || syl.nucleus_index >= syl.segments.length)) {
        errors.push(syl.id + ' 的 nucleus_index 超出音段范围');
      }
      if (syl.targets.some(t => t.end_smp <= t.start_smp)) {
        errors.push(syl.id + ' 的 targets 含无效区间 (end_smp <= start_smp)');
      }
    }
  }
  if (p.f0_pins?.some(pin => pin.end_smp <= pin.start_smp)) {
    errors.push('f0_pins 含无效区间 (end_smp <= start_smp)');
  }
  for (const track of Object.values(p.tracks)) {
    if (track.clip_order?.some(id => !Object.hasOwn(p.clips, id)) ||
        track.layer_order?.some(id => !Object.hasOwn(p.layers, id))) errors.push(track.id + ' 引用了缺失的轨道内容');
  }
  const hint = errors.find(Boolean);
  return hint ? fail({ code: 'validation_error', field: 'project', hint }) : ok(p);
}
