import type { Schema, Types } from 'mongoose';

/**
 * Shapes every document the way the API contract expects when it is turned
 * into JSON: `_id` becomes a string `id`, and `__v` and `passwordHash` are
 * never sent. Apply it to every schema, sub-document schemas included.
 */
export function toJsonPlugin(schema: Schema): void {
  schema.set('toJSON', {
    virtuals: false,
    versionKey: false,
    transform(_doc, ret: Record<string, unknown>) {
      if (ret._id !== undefined) {
        ret.id = (ret._id as Types.ObjectId).toString();
        delete ret._id;
      }
      delete ret.passwordHash;
      return ret;
    },
  });
}
