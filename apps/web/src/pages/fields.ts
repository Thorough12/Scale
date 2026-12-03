export const FIELD_LABELS: Record<string, string> = {
  dob: 'Date of birth', gender: 'Gender', phone: 'Phone', street: 'Street address', unit: 'Apt / unit', state: 'State', race: 'Race', ethnicity: 'Ethnicity',
  marital_status: 'Marital status', languages_spoken: 'Languages spoken', emergency_name: 'Emergency contact', emergency_relationship: 'Relationship',
  emergency_phone: 'Emergency phone', medicaid_id: 'Medicaid ID', insurance: 'Payer / insurance', physician: 'Primary physician', diagnoses: 'Diagnoses',
  allergies: 'Allergies', mobility: 'Mobility', care_needs: 'Care needs', aide_preferences: 'Caregiver preferences', certifications: 'Certifications',
  cert_expiry: 'Certification expires', hire_date: 'Hire date', transportation: 'Transportation', skills: 'Skills', availability: 'Availability', title: 'Job title',
};
export const SECTIONS: Record<string, [string, string[]][]> = {
  client: [['Contact', ['phone', 'street', 'unit', 'state']], ['Demographics', ['dob', 'gender', 'race', 'ethnicity', 'marital_status', 'languages_spoken']],
    ['Care', ['diagnoses', 'allergies', 'mobility', 'care_needs', 'aide_preferences', 'physician', 'insurance', 'medicaid_id']],
    ['Emergency contact', ['emergency_name', 'emergency_relationship', 'emergency_phone']]],
  aide: [['Contact', ['phone', 'street', 'unit', 'state']], ['Demographics', ['dob', 'gender', 'race', 'ethnicity', 'marital_status', 'languages_spoken']],
    ['Work', ['certifications', 'cert_expiry', 'hire_date', 'transportation', 'skills', 'availability']], ['Emergency contact', ['emergency_name', 'emergency_relationship', 'emergency_phone']]],
  admin: [['Contact', ['title', 'phone', 'gender']]],
};
export const CHOICES: Record<string, string[]> = {
  gender: ['', 'Female', 'Male', 'Non-binary', 'Prefer not to say'],
  ethnicity: ['', 'Hispanic or Latino', 'Not Hispanic or Latino', 'Prefer not to say'],
  race: ['', 'American Indian or Alaska Native', 'Asian', 'Black or African American', 'Native Hawaiian or Other Pacific Islander', 'White', 'Two or more races', 'Prefer not to say'],
  marital_status: ['', 'Single', 'Married', 'Partnered', 'Divorced', 'Widowed', 'Prefer not to say'],
};
export const LONG_FIELDS = ['diagnoses', 'care_needs', 'aide_preferences', 'skills', 'availability', 'allergies'];
export const DATE_FIELDS = ['dob', 'cert_expiry', 'hire_date'];
