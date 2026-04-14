const { Schema } = require('mongoose');
const contactSchema = new Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true },
    company: { type: String, trim: true, default: '' },
    role: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true, default: '' },
    notes: { type: String, default: '' },
    attributes: {
      type: Map,
      of: String,
      default: {},
    },
  },
  { timestamps: true },
);

contactSchema.index({ user: 1, company: 1 });
contactSchema.index({ user: 1, name: 1 });
contactSchema.index({ user: 1, createdAt: -1, _id: -1 });
contactSchema.index({ user: 1, updatedAt: -1, _id: -1 });
contactSchema.index({ user: 1, 'attributes.city': 1 });
contactSchema.index({ user: 1, 'attributes.state': 1 });
contactSchema.index({ user: 1, 'attributes.$**': 1 });
contactSchema.index(
  { name: 'text', company: 'text', notes: 'text' },
  { name: 'contact_text_search' },
);

export default contactSchema;
