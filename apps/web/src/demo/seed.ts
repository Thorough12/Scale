// Sample agency for the demo: the same people and two-week schedule as the server's seed script.
export const DEMO_PASSWORD = 'CareTeam!2026';

export type DUser = {
  id: number; role: 'admin' | 'aide' | 'client'; email: string; password: string; first_name: string; last_name: string;
  preferred_language: string; city: string; zip: string; lat: number | null; lng: number | null; phi: Record<string, string>;
  status: 'active' | 'disabled' | 'deleted'; must_change_password?: boolean; last_login_at?: string; created_at: string;
  sms_consent?: 'granted' | 'declined' | null; sms_consent_at?: string | null;
};
export type DShift = { id: number; client: number; aide: number | null; start_at: string; end_at: string; status: string; care_type: string; notes?: string; cancel_reason?: string };

export function seedDemo() {
  let id = 0;
  const created = new Date(Date.now() - 90 * 864e5).toISOString();
  const users: DUser[] = [];
  const add = (role: DUser['role'], email: string, first: string, last: string, lang: string, city: string, zip: string, lat: number, lng: number, phi: Record<string, string>) => {
    const u: DUser = { id: ++id, role, email, password: DEMO_PASSWORD, first_name: first, last_name: last, preferred_language: lang, city, zip, lat, lng, phi, status: 'active', created_at: created };
    users.push(u); return u.id;
  };

  const admin = add('admin', 'admin@brightwater.care', 'Dana', 'Whitfield', 'en', 'Philadelphia', '19103', 39.952, -75.172, { title: 'Care coordinator', phone: '(215) 555-0141', gender: 'Female' });
  add('admin', 'ops@brightwater.care', 'Marcus', 'Bell', 'en', 'Philadelphia', '19103', 39.952, -75.172, { title: 'Scheduling manager', phone: '(215) 555-0142', gender: 'Male' });

  const aideRows: [string, string, string, string, string, string, number, number, string, string, string][] = [
    ['maria.lopez@brightwater.care', 'Maria', 'Lopez', 'es', 'Philadelphia', '19125', 39.976, -75.126, 'HHA, CPR', 'Car', 'English, Spanish'],
    ['james.okafor@brightwater.care', 'James', 'Okafor', 'en', 'Philadelphia', '19143', 39.944, -75.227, 'CNA, CPR, First aid', 'Transit', 'English, Igbo'],
    ['lin.chen@brightwater.care', 'Lin', 'Chen', 'zh', 'Philadelphia', '19107', 39.953, -75.157, 'HHA', 'Transit', 'Mandarin, Cantonese, English'],
    ['rose.pierre@brightwater.care', 'Rose', 'Pierre', 'ht', 'Upper Darby', '19082', 39.958, -75.269, 'CNA, Dementia care', 'Car', 'Haitian Creole, French, English'],
    ['olga.ivanova@brightwater.care', 'Olga', 'Ivanova', 'ru', 'Philadelphia', '19116', 40.117, -75.016, 'HHA, Hoyer lift', 'Car', 'Russian, English'],
    ['tasha.green@brightwater.care', 'Tasha', 'Green', 'en', 'Philadelphia', '19144', 40.034, -75.175, 'CNA, CPR', 'Car', 'English'],
    ['minh.nguyen@brightwater.care', 'Minh', 'Nguyen', 'vi', 'Philadelphia', '19148', 39.920, -75.159, 'HHA, Medication reminders', 'Car', 'Vietnamese, English'],
    ['grace.kim@brightwater.care', 'Grace', 'Kim', 'ko', 'Cheltenham', '19012', 40.060, -75.102, 'HHA', 'Car', 'Korean, English'],
    ['devon.harris@brightwater.care', 'Devon', 'Harris', 'en', 'Trenton', '08608', 40.220, -74.764, 'CNA', 'Car', 'English'],
  ];
  const streets = ['Girard Ave', 'Baltimore Ave', 'Race St', 'Garrett Rd', 'Bustleton Ave', 'Germantown Ave', 'Snyder Ave', 'Church Rd', 'Hamilton Ave'];
  const aides = aideRows.map(([email, f, l, lang, city, zip, lat, lng, certs, transport, langs], i) => add('aide', email, f, l, lang, city, zip, lat, lng, {
    dob: `19${78 + i}-0${(i % 9) + 1}-1${i}`, gender: ['Female', 'Male', 'Female', 'Female', 'Female', 'Female', 'Male', 'Female', 'Male'][i]!,
    phone: `(215) 555-01${50 + i}`, street: `${120 + i * 37} ${streets[i]}`, state: i === 8 ? 'NJ' : 'PA', certifications: certs, cert_expiry: '2027-06-30',
    hire_date: `202${i % 5}-03-01`, transportation: transport, languages_spoken: langs, ethnicity: i === 0 ? 'Hispanic or Latino' : 'Not Hispanic or Latino',
    emergency_name: 'On file', emergency_relationship: 'Spouse', emergency_phone: `(215) 555-02${10 + i}`, availability: 'Weekdays, some weekends',
  }));

  const clientRows: [string, string, string, string, string, string, number, number, string, string, string][] = [
    ['walter.green@example.com', 'Walter', 'Green', 'en', 'Philadelphia', '19146', 39.938, -75.180, 'Type 2 diabetes, hypertension', 'Walker', 'Bathing, meal prep, medication reminders'],
    ['ana.rodriguez@example.com', 'Ana', 'Rodríguez', 'es', 'Philadelphia', '19133', 39.993, -75.141, 'COPD', 'Independent with cane', 'Light housekeeping, companionship, errands'],
    ['harold.fitz@example.com', 'Harold', 'Fitzgerald', 'en', 'Philadelphia', '19119', 40.053, -75.191, "Parkinson's disease", 'Wheelchair', 'Transfers, bathing, dressing'],
    ['mei.wong@example.com', 'Mei', 'Wong', 'zh', 'Philadelphia', '19107', 39.955, -75.155, 'Osteoarthritis', 'Walker', 'Personal care, meal prep'],
    ['bernard.lewis@example.com', 'Bernard', 'Lewis', 'en', 'Philadelphia', '19131', 39.985, -75.225, 'CHF, early dementia', 'Walker', 'Supervision, medication reminders, meals'],
    ['svetlana.petrova@example.com', 'Svetlana', 'Petrova', 'ru', 'Philadelphia', '19115', 40.090, -75.041, 'Post hip replacement', 'Walker', 'Bathing, PT exercises, housekeeping'],
    ['dorothy.johnson@example.com', 'Dorothy', 'Johnson', 'en', 'Philadelphia', '19121', 39.982, -75.178, "Alzheimer's (moderate)", 'Independent, wanders', 'Supervision, redirection, personal care'],
    ['thanh.tran@example.com', 'Thanh', 'Tran', 'vi', 'Philadelphia', '19148', 39.918, -75.162, 'Stroke recovery, left side weakness', 'Wheelchair', 'Transfers, feeding assistance, bathing'],
    ['eleanor.price@example.com', 'Eleanor', 'Price', 'en', 'Wynnewood', '19096', 39.996, -75.276, 'Macular degeneration', 'Independent', 'Errands, reading mail, companionship'],
  ];
  const cStreets = ['Christian St', 'N 5th St', 'Wissahickon Ave', 'Arch St', 'Lancaster Ave', 'Red Lion Rd', 'W Diamond St', 'Jackson St', 'Lancaster Ave'];
  const ec = ['Karen Green', 'Luis Rodríguez', 'Patricia Fitzgerald', 'David Wong', 'Angela Lewis', 'Igor Petrov', 'Michael Johnson', 'Linh Tran', 'Susan Price'];
  const clients = clientRows.map(([email, f, l, lang, city, zip, lat, lng, dx, mobility, needs], i) => add('client', email, f, l, lang, city, zip, lat, lng, {
    dob: `19${38 + i * 3}-1${i % 2}-0${(i % 8) + 1}`, gender: ['Male', 'Female', 'Male', 'Female', 'Male', 'Female', 'Female', 'Male', 'Female'][i]!,
    phone: `(215) 555-03${10 + i}`, street: `${400 + i * 53} ${cStreets[i]}`, state: 'PA', medicaid_id: `M${String(482910 + i * 7731).padStart(9, '0')}`,
    insurance: ['Medicaid waiver', 'Medicare + Medicaid', 'Private pay', 'Long-term care insurance'][i % 4]!, physician: ['Dr. Patel', 'Dr. Romero', 'Dr. Okonkwo', 'Dr. Liu'][i % 4]!,
    diagnoses: dx, allergies: ['Penicillin', 'None known', 'Latex', 'Sulfa drugs'][i % 4]!, mobility, care_needs: needs,
    languages_spoken: ({ en: 'English', es: 'Spanish', zh: 'Cantonese', ru: 'Russian', vi: 'Vietnamese' } as Record<string, string>)[lang]!,
    emergency_name: ec[i]!, emergency_relationship: ['Daughter', 'Son', 'Wife', 'Son', 'Daughter', 'Son', 'Son', 'Daughter', 'Niece'][i]!, emergency_phone: `(267) 555-04${10 + i}`,
    race: ['Black or African American', 'White', 'White', 'Asian', 'Black or African American', 'White', 'Black or African American', 'Asian', 'White'][i]!,
    ethnicity: i === 1 ? 'Hispanic or Latino' : 'Not Hispanic or Latino', marital_status: ['Widowed', 'Widowed', 'Married', 'Widowed', 'Divorced', 'Widowed', 'Widowed', 'Married', 'Single'][i]!,
  }));

  // Two weeks of visits in the viewer's own time zone, starting this Monday.
  const monday = new Date(); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const at = (day: number, hour: number) => { const d = new Date(monday); d.setDate(d.getDate() + day); d.setHours(Math.floor(hour), (hour % 1) * 60, 0, 0); return d; };
  const plan: [number, number, number[], number, number, string][] = [
    [0, 1, [0, 1, 2, 3, 4], 8, 4, 'Personal care'], [1, 0, [0, 2, 4], 10, 3, 'Companionship'], [2, 5, [0, 1, 2, 3, 4, 5], 7, 6, 'Personal care'],
    [3, 2, [1, 3, 5], 9, 4, 'Personal care'], [4, 3, [0, 1, 2, 3, 4], 13, 5, 'Medication reminders'], [5, 4, [0, 2, 4], 9, 4, 'Personal care'],
    [6, 3, [5, 6], 9, 8, 'Respite'], [6, 5, [0, 1, 2, 3, 4], 14.5, 6, 'Companionship'], [7, 6, [0, 1, 2, 3, 4, 5, 6], 8, 5, 'Personal care'],
    [8, 7, [1, 4], 11, 3, 'Transportation'], [0, 0, [5], 9, 4, 'Personal care'],
  ];
  const notes = ['Use side door; key in lockbox (code with office).', 'Prefers conversation in Spanish. Likes walks if weather allows.', 'Use gait belt for transfers.', '',
    'Check pill organizer — evening dose.', 'PT exercises sheet on fridge.', 'Do not leave alone. Door alarm on.', 'Soft diet. Thickened liquids.', 'Read mail aloud; help with bills.'];
  const shifts: DShift[] = [];
  const now = new Date();
  for (const week of [0, 1]) for (const [ci, ai, days, h, len, care] of plan) for (const d of days) {
    const start = at(week * 7 + d, h), end = new Date(+start + len * 3600e3);
    const past = end < now;
    const open = !past && ((week === 1 && ci === 4 && d === 2) || (week === 0 && ci === 2 && d === 5) || (week === 1 && ci === 8 && d === 4));
    shifts.push({ id: ++id, client: clients[ci]!, aide: open ? null : aides[ai]!, start_at: start.toISOString(), end_at: end.toISOString(),
      status: open ? 'open' : past ? 'completed' : 'scheduled', care_type: care, notes: notes[ci] || undefined });
  }
  shifts.push({ id: ++id, client: clients[1]!, aide: null, start_at: at(9, 13).toISOString(), end_at: at(9, 16).toISOString(), status: 'requested', care_type: 'Transportation', notes: 'Cardiology appointment at Temple — need escort and wait.' });

  const ago = (h: number) => new Date(Date.now() - h * 3600e3).toISOString();
  const messages = [
    { id: ++id, sender: clients[1]!, recipient: admin, parent: null, subject: 'Cita con el cardiólogo', body: 'Hola, necesito ayuda para ir a mi cita con el cardiólogo la próxima semana. ¿Puede venir María conmigo? Gracias.', lang: 'es', created: ago(26), read: ago(25), sDel: false, rDel: false },
    { id: ++id, sender: admin, recipient: clients[1]!, parent: null as number | null, subject: 'Re: Cita con el cardiólogo', body: 'Hi Ana — we received your request and will confirm a caregiver by Friday.', lang: 'en', created: ago(24), read: null, sDel: false, rDel: false },
    { id: ++id, sender: aides[0]!, recipient: admin, parent: null, subject: 'Mileage for November', body: 'Hi Dana, I submitted my mileage log for November. Let me know if you need receipts.', lang: 'en', created: ago(5), read: null, sDel: false, rDel: false },
    { id: ++id, sender: admin, recipient: aides[2]!, parent: null, subject: 'Welcome to the team', body: 'Lin, welcome aboard! Your orientation checklist is complete. Reach out any time.', lang: 'en', created: ago(50), read: null, sDel: false, rDel: false },
    { id: ++id, sender: aides[1]!, recipient: clients[0]!, parent: null, subject: 'Tomorrow', body: 'Good evening Mr. Green, I will bring the shower chair tomorrow morning. See you at 8.', lang: 'en', created: ago(16), read: null, sDel: false, rDel: false },
  ];
  messages[1]!.parent = messages[0]!.id;
  const notifications = [{ id: ++id, user: admin, kind: 'request', title: 'Ana Rodríguez requested a visit', body: 'Transportation · next week', link: '/today', read_at: null, created_at: ago(26) }];
  return { users, shifts, messages, notifications };
}
