const mongoose = require('mongoose');
const { contactSchema } = require('@librechat/data-schemas');

const Contact = mongoose.models.Contact || mongoose.model('Contact', contactSchema);

module.exports = Contact;
