import fs from 'fs';
import path from 'path';
import { generateValidTckn } from '../src/domain/validators/tckn-validator';

const FIRST_NAMES = [
  'Ahmet', 'Mehmet', 'Mustafa', 'Ali', 'Hüseyin', 'Hasan', 'İbrahim', 'İsmail',
  'Yusuf', 'Ömer', 'Emre', 'Burak', 'Murat', 'Can', 'Kerem', 'Deniz',
  'Ayşe', 'Fatma', 'Emine', 'Hatice', 'Zeynep', 'Elif', 'Merve', 'Büşra',
  'Selin', 'Ece', 'Yağmur', 'İrem', 'Gizem', 'Seda', 'Aslı', 'Ceren',
];

const LAST_NAMES = [
  'Yılmaz', 'Kaya', 'Demir', 'Çelik', 'Şahin', 'Yıldız', 'Yıldırım', 'Öztürk',
  'Aydın', 'Özdemir', 'Arslan', 'Doğan', 'Kılıç', 'Aslan', 'Çetin', 'Kara',
  'Koç', 'Kurt', 'Özkan', 'Şimşek', 'Polat', 'Korkmaz', 'Çakır', 'Erdoğan',
];

const DOMAINS = ['gmail.com', 'outlook.com', 'hotmail.com', 'yui-test.com.tr', 'kurumsal.net'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function asciiSlug(value: string): string {
  return value
    .replace(/Ç/g, 'c')
    .replace(/ç/g, 'c')
    .replace(/Ğ/g, 'g')
    .replace(/ğ/g, 'g')
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/Ö/g, 'o')
    .replace(/ö/g, 'o')
    .replace(/Ş/g, 's')
    .replace(/ş/g, 's')
    .replace(/Ü/g, 'u')
    .replace(/ü/g, 'u')
    .toLowerCase();
}

async function generateCsv(rowCount: number, outputPath: string, seedOffset: number = 0): Promise<void> {
  const absoluteOut = path.resolve(outputPath);
  await fs.promises.mkdir(path.dirname(absoluteOut), { recursive: true });

  const stream = fs.createWriteStream(absoluteOut, { encoding: 'utf8', highWaterMark: 256 * 1024 });
  const header =
    'Customer ID,First Name,Last Name,National ID,Email,Phone,Birth Date,Created Date\n';
  stream.write(header);

  const startedAt = Date.now();
  let buffer = '';
  const flushThreshold = 5000;

  for (let i = 1; i <= rowCount; i++) {
    const idx = i + seedOffset;
    const firstName = FIRST_NAMES[idx % FIRST_NAMES.length];
    const lastName = LAST_NAMES[(idx * 7) % LAST_NAMES.length];
    const domain = DOMAINS[idx % DOMAINS.length];

    let customerId = `CUST-${String(idx).padStart(8, '0')}`;
    let nationalId = generateValidTckn(100_000_000 + idx);
    let email = `${asciiSlug(firstName)}.${asciiSlug(lastName)}.${idx}@${domain}`;
    let phone = `+905${String(300_000_000 + (idx % 699_999_999)).padStart(9, '0')}`;

    const birthYear = 1955 + (idx % 48);
    const birthMonth = 1 + (idx % 12);
    const birthDay = 1 + (idx % 28);
    let birthDate = `${birthYear}-${pad2(birthMonth)}-${pad2(birthDay)}`;

    const createdYear = 2021 + (idx % 5);
    const createdMonth = 1 + ((idx * 3) % 12);
    const createdDay = 1 + ((idx * 5) % 28);
    let createdDate = `${createdYear}-${pad2(createdMonth)}-${pad2(createdDay)}T${pad2(idx % 24)}:${pad2((idx * 7) % 60)}:00Z`;

    // Inject realistic error & duplicate distribution (~5% validation errors, ~3% duplicates)
    const mod = i % 100;
    if (mod === 11) {
      // Invalid TCKN checksum
      nationalId = '12345678901';
    } else if (mod === 23) {
      // Invalid Email
      email = `gecersiz-email-${idx}`;
    } else if (mod === 37) {
      // Missing required First Name
      buffer += `${customerId},,${lastName},${nationalId},${email},${phone},${birthDate},${createdDate}\n`;
      continue;
    } else if (mod === 53) {
      // Invalid Birth Date (Feb 31)
      birthDate = '1992-02-31';
    } else if (mod === 71) {
      // Created Date before Birth Date
      createdDate = '1950-01-01T10:00:00Z';
    } else if (mod === 41 || mod === 83 || mod === 97) {
      // Intentional duplicate: mix of in-chunk (i-25) and cross-chunk (i-2995) duplicates
      const lookback = mod === 97 && i > 3000 ? 2995 : 25;
      const dupTarget = Math.max(1, i - lookback) + seedOffset;
      const dupFirst = FIRST_NAMES[dupTarget % FIRST_NAMES.length];
      const dupLast = LAST_NAMES[(dupTarget * 7) % LAST_NAMES.length];
      customerId = `CUST-${String(dupTarget).padStart(8, '0')}`;
      nationalId = generateValidTckn(100_000_000 + dupTarget);
      email = `${asciiSlug(dupFirst)}.${asciiSlug(dupLast)}.${dupTarget}@${DOMAINS[dupTarget % DOMAINS.length]}`;
    }

    buffer += `${customerId},${firstName},${lastName},${nationalId},${email},${phone},${birthDate},${createdDate}\n`;

    if (i % flushThreshold === 0) {
      if (!stream.write(buffer)) {
        await new Promise<void>((resolve) => stream.once('drain', resolve));
      }
      buffer = '';
    }
  }

  if (buffer.length > 0) {
    stream.write(buffer);
  }

  await new Promise<void>((resolve, reject) => {
    stream.on('finish', resolve);
    stream.on('error', reject);
    stream.end();
  });

  const stat = await fs.promises.stat(absoluteOut);
  const sizeMb = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(
    `Generated ${rowCount.toLocaleString()} rows -> ${absoluteOut} (${sizeMb} MB) in ${Date.now() - startedAt} ms`,
  );
}

const rowsArg = Number(process.argv[2] ?? 10_000);
const outArg = process.argv[3] ?? path.resolve(__dirname, '../../sample-data/sample_customers_10k.csv');
const offsetArg = Number(process.argv[4] ?? 0);

generateCsv(rowsArg, outArg, offsetArg).catch((err) => {
  console.error('Failed to generate sample CSV:', err);
  process.exit(1);
});
