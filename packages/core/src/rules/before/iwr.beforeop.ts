import type { BeforeOp, CreatureEntity } from "../../types.ts";
import { defineBeforeOp } from "../beforeop-def.ts";
import { typeMatches } from "../damage-type.ts";

export interface IwrInput {
  immunities: string[];
  weaknesses: { type: string; value: number }[];
  resistances: { type: string; value: number }[];
}

export function fieldsIwr(entity: CreatureEntity): IwrInput {
  return {
    immunities: entity.fields.immunities,
    weaknesses: entity.fields.weaknesses,
    resistances: entity.fields.resistances,
  };
}

export function mergeIwr(parts: IwrInput[]): IwrInput {
  const immunities: string[] = [];
  const weaknesses: { type: string; value: number }[] = [];
  const resistances: { type: string; value: number }[] = [];
  for (const part of parts) {
    for (const item of part.immunities) {
      if (!immunities.includes(item)) {
        immunities.push(item);
      }
    }
    weaknesses.push(...part.weaknesses);
    resistances.push(...part.resistances);
  }
  return { immunities, weaknesses, resistances };
}

export function applyIwr(amount: number, damageType: string, iwr: IwrInput): { amount: number; immune: boolean } {
  if (iwr.immunities.some((item) => typeMatches(item, damageType))) {
    return { amount: 0, immune: true };
  }
  let next = amount;
  for (const weak of iwr.weaknesses) {
    if (typeMatches(weak.type, damageType)) {
      next += weak.value;
    }
  }
  for (const resist of iwr.resistances) {
    if (typeMatches(resist.type, damageType)) {
      next = Math.max(0, next - resist.value);
    }
  }
  return { amount: next, immune: false };
}

export function iwrFromHook(op: Extract<BeforeOp, { op: "iwr" }>): IwrInput {
  return {
    immunities: op.immunity ?? [],
    weaknesses: op.weakness ?? [],
    resistances: op.resistance ?? [],
  };
}

export default defineBeforeOp({ kind: "iwr" });
