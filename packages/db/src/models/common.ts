import { model, models, type Model, type Schema } from 'mongoose';
import { v7 as uuidv7 } from 'uuid';

export function newId(): string {
  return uuidv7();
}

/**
 * Kept as a literal (not `SchemaOptions`) so each `new Schema<Doc>()` keeps its
 * own `_id: string` type instead of inheriting the default `ObjectId`.
 */
export const baseSchemaOptions = {
  timestamps: true,
  versionKey: false,
  toJSON: {
    virtuals: true,
    transform: (_doc: unknown, ret: Record<string, unknown>) => {
      ret.id = String(ret._id);
      delete ret._id;
      delete ret.__v;
      return ret;
    },
  },
} as const;

export function defineModel<T>(name: string, schema: Schema<T>): Model<T> {
  return (models[name] as Model<T> | undefined) ?? model<T>(name, schema);
}
