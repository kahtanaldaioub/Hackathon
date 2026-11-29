import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { toJsonPlugin } from '../to-json.plugin.js';

@Schema({ timestamps: true })
export class City {
  /** Arabic name, shown in the UI. */
  @Prop({ required: true, trim: true })
  name!: string;

  @Prop({ required: true, trim: true, unique: true })
  nameEn!: string;

  /** Position on the corridor, starting at 0. */
  @Prop({ required: true, min: 0, index: true })
  corridorOrder!: number;
}

export type CityDocument = HydratedDocument<City>;
export const CitySchema = SchemaFactory.createForClass(City);
CitySchema.plugin(toJsonPlugin);
