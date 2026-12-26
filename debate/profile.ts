// What makes a feature risky enough for the Max profile.
// shortcut: English words only, extend the lists when plans come in other languages.
const TOPICS: [string, RegExp][] = [
  ['sign-in', /\b(sign[- ]?(in|up)|log[- ]?in|auth(?!or)|password|oauth|jwt|2fa|mfa)/i],
  ['payments', /\b(payment|billing|invoice|checkout|refund|payout|subscription|stripe)/i],
  ['personal data', /\b(personal data|personal information|pii\b|gdpr|date of birth|phone number|email address|health data|consent)/i],
  ['migrations', /\bmigrations?\b/i],
];

export const riskyTopics = (plan: string): string[] => TOPICS.filter(([, re]) => re.test(plan)).map(([name]) => name);
