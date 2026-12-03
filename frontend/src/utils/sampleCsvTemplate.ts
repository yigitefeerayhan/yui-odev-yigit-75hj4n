function generateValidTckn(seed: number): string {
  const base = 100_000_000 + (Math.abs(Math.floor(seed)) % 899_999_999);
  const str = String(base);
  const d = str.split('').map(Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const tenth = (((odd * 7 - even) % 10) + 10) % 10;
  const eleventh = (odd + even + tenth) % 10;
  return `${str}${tenth}${eleventh}`;
}

export function downloadDemoCsvTemplate(): void {
  const ts = Math.floor(Date.now() / 1000) % 100_000;
  const baseSeed = 750_000_000 + ts * 50;

  const firstNames = ['Ahmet', 'Zeynep', 'Murat', 'Elif', 'Emre', 'Selin', 'Can', 'İrem', 'Burak', 'Deniz'];
  const lastNames = ['Yılmaz', 'Kaya', 'Demir', 'Çelik', 'Şahin', 'Arslan', 'Koç', 'Aydın', 'Öztürk', 'Kara'];
  const phoneVariants = [
    (i: number) => `+90 532 100 ${String(10 + i).padStart(2, '0')} ${String(20 + i).padStart(2, '0')}`,
    (i: number) => `0535 200 ${String(10 + i).padStart(2, '0')} ${String(30 + i).padStart(2, '0')}`,
    (i: number) => `542300${String(1000 + i).padStart(4, '0')}`,
    (i: number) => `0212 400 ${String(10 + i).padStart(2, '0')} ${String(40 + i).padStart(2, '0')}`,
    (i: number) => `0090 555 500 ${String(10 + i).padStart(2, '0')} ${String(50 + i).padStart(2, '0')}`,
  ];

  const rows: string[] = [
    'Customer ID,First Name,Last Name,National ID,Email,Phone,Birth Date,Created Date',
  ];

  // 14 valid customers showcasing all accepted Turkish phone formats
  for (let i = 1; i <= 14; i++) {
    const fn = firstNames[i % firstNames.length];
    const ln = lastNames[i % lastNames.length];
    const tckn = generateValidTckn(baseSeed + i);
    const cid = `DEMO-${ts}-${String(i).padStart(3, '0')}`;
    const email = `demo.${ts}.${i}@yuiteknoloji.test`;
    const phone = phoneVariants[i % phoneVariants.length](i);
    const birthDate = `${1980 + i}-0${(i % 9) + 1}-${String(10 + i).padStart(2, '0')}`;
    const createdDate = `2025-05-${String(10 + (i % 15)).padStart(2, '0')}T10:30:00Z`;
    rows.push(`${cid},${fn},${ln},${tckn},${email},${phone},${birthDate},${createdDate}`);
  }

  // 4 realistic validation error rows
  rows.push(
    `DEMO-${ts}-ERR1,Hatalı,TCKN,12345678901,err1.${ts}@test.com,+905321112233,1990-01-15,2025-01-01T09:00:00Z`,
  );
  rows.push(
    `DEMO-${ts}-ERR2,Hatalı,Email,${generateValidTckn(baseSeed + 30)},gecersiz-mail,05321112244,1991-04-20,2025-01-01T09:00:00Z`,
  );
  rows.push(
    `DEMO-${ts}-ERR3,Hatalı,Telefon,${generateValidTckn(baseSeed + 31)},err3.${ts}@test.com,0000000000,1992-07-12,2025-01-01T09:00:00Z`,
  );
  rows.push(
    `DEMO-${ts}-ERR4,,EksikAd,${generateValidTckn(baseSeed + 32)},err4.${ts}@test.com,+905321112255,1995-02-31,2025-01-01T09:00:00Z`,
  );

  // 2 intentional duplicate rows (copy of row #1 and #2)
  rows.push(rows[1]);
  rows.push(rows[2]);

  const blob = new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `yui_demo_musteriler_${ts}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
