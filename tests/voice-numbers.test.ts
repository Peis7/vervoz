import { describe, expect, it } from 'vitest';
import { cardinal, forVoice, ordinal } from '../src/voice/numbers';

describe('cardinals', () => {
  it('reads Spanish numbers', () => {
    const c = (n: number) => cardinal(n, 'es');
    expect(c(0)).toBe('cero');
    expect(c(1)).toBe('uno');
    expect(c(16)).toBe('dieciséis');
    expect(c(21)).toBe('veintiuno');
    expect(c(31)).toBe('treinta y uno');
    expect(c(100)).toBe('cien');
    expect(c(101)).toBe('ciento uno');
    expect(c(143)).toBe('ciento cuarenta y tres');
    expect(c(500)).toBe('quinientos');
    expect(c(1000)).toBe('mil');
    expect(c(1250)).toBe('mil doscientos cincuenta');
    expect(c(2027)).toBe('dos mil veintisiete');
    expect(c(21000)).toBe('veintiún mil');
    expect(c(100000)).toBe('cien mil');
    expect(c(1_000_000)).toBe('un millón');
    expect(c(2_500_000)).toBe('dos millones quinientos mil');
    expect(c(21_000_000)).toBe('veintiún millones');
    expect(c(1_000_000_000)).toBe('mil millones');
    expect(cardinal(21, 'es', true)).toBe('veintiún');
    expect(cardinal(1, 'es', true)).toBe('un');
  });

  it('reads English numbers', () => {
    const c = (n: number) => cardinal(n, 'en');
    expect(c(0)).toBe('zero');
    expect(c(25)).toBe('twenty-five');
    expect(c(143)).toBe('one hundred forty-three');
    expect(c(1250)).toBe('one thousand two hundred fifty');
    expect(c(3_000_000)).toBe('three million');
    expect(c(1_002_003_004)).toBe('one billion two million three thousand four');
  });

  it('reads Brazilian Portuguese numbers', () => {
    const c = (n: number) => cardinal(n, 'pt');
    expect(c(16)).toBe('dezesseis');
    expect(c(25)).toBe('vinte e cinco');
    expect(c(100)).toBe('cem');
    expect(c(101)).toBe('cento e um');
    expect(c(143)).toBe('cento e quarenta e três');
    expect(c(1000)).toBe('mil');
    expect(c(1005)).toBe('mil e cinco');
    expect(c(1200)).toBe('mil e duzentos');
    expect(c(1250)).toBe('mil duzentos e cinquenta');
    expect(c(2027)).toBe('dois mil e vinte e sete');
    expect(c(1_000_000)).toBe('um milhão');
    expect(c(2_000_000_000)).toBe('dois bilhões');
  });

  it('refuses what it cannot read', () => {
    expect(() => cardinal(1e12, 'es')).toThrow();
    expect(() => cardinal(-1, 'en')).toThrow();
    expect(() => ordinal(100, 'es')).toThrow();
  });
});

describe('ordinals', () => {
  it('reads them in each language', () => {
    expect(ordinal(1, 'en')).toBe('first');
    expect(ordinal(3, 'en')).toBe('third');
    expect(ordinal(12, 'en')).toBe('twelfth');
    expect(ordinal(20, 'en')).toBe('twentieth');
    expect(ordinal(21, 'en')).toBe('twenty-first');
    expect(ordinal(3, 'es')).toBe('tercero');
    expect(ordinal(3, 'es', false, true)).toBe('tercer');
    expect(ordinal(1, 'es', true)).toBe('primera');
    expect(ordinal(11, 'es')).toBe('undécimo');
    expect(ordinal(21, 'es')).toBe('vigésimo primero');
    expect(ordinal(1, 'pt')).toBe('primeiro');
    expect(ordinal(3, 'pt', true)).toBe('terceira');
    expect(ordinal(11, 'pt')).toBe('décimo primeiro');
  });
});

describe('sentences for the voice', () => {
  const cases: [string, 'es' | 'en' | 'pt', string][] = [
    // Spanish
    ['La entrada cuesta 25 dólares.', 'es', 'La entrada cuesta veinticinco dólares.'],
    ['Cuesta $25.', 'es', 'Cuesta veinticinco dólares.'],
    ['Cuesta 25,50 €.', 'es', 'Cuesta veinticinco euros con cincuenta centavos.'],
    ['Reunimos 1.250 euros.', 'es', 'Reunimos mil doscientos cincuenta euros.'],
    ['Empieza a las 3:30.', 'es', 'Empieza a las tres y media.'],
    ['Abrimos a las 10:00 y cerramos a las 18:45.', 'es', 'Abrimos a las diez en punto y cerramos a las dieciocho y cuarenta y cinco.'],
    ['A la 1:15.', 'es', 'A la una y cuarto.'],
    ['Nos vemos el 15/03/2027.', 'es', 'Nos vemos el quince de marzo de dos mil veintisiete.'],
    ['El 21 de marzo.', 'es', 'El veintiuno de marzo.'],
    ['Caminamos 21 kilómetros.', 'es', 'Caminamos veintiún kilómetros.'],
    ['Subió un 40%.', 'es', 'Subió un cuarenta por ciento.'],
    ['Está en el 3.º piso.', 'es', 'Está en el tercer piso.'],
    ['Quedó en 1.º lugar.', 'es', 'Quedó en primer lugar.'],
    ['Llegó la 1.ª.', 'es', 'Llegó la primera.'],
    ['Vive en el 3er piso.', 'es', 'Vive en el tercer piso.'],
    ['Hace 25 °C.', 'es', 'Hace veinticinco grados Celsius.'],
    ['Pesa 3,5 kilos.', 'es', 'Pesa tres coma cinco kilos.'],
    ['Costó US$ 1,2 millones.', 'es', 'Costó uno coma dos millones de dólares.'],
    ['Entre 10-12 personas.', 'es', 'Entre diez a doce personas.'],
    ['Llama al 555-1234.', 'es', 'Llama al cinco cinco cinco, uno dos tres cuatro.'],
    ['El agente 007.', 'es', 'El agente cero cero siete.'],
    ['Hace -5 grados.', 'es', 'Hace menos cinco grados.'],
    ['Usamos 5G.', 'es', 'Usamos cinco G.'],
    // English
    ['Tickets cost $25.', 'en', 'Tickets cost twenty-five dollars.'],
    ['It costs $25.50.', 'en', 'It costs twenty-five dollars and fifty cents.'],
    ['We raised €1,250.', 'en', 'We raised one thousand two hundred fifty euros.'],
    ['It cost $1.2 million.', 'en', 'It cost one point two million dollars.'],
    ['The talk starts at 10:30.', 'en', 'The talk starts at ten thirty.'],
    ['Come at 3:05 p.m.', 'en', 'Come at three oh five P M.'],
    ['Doors open at 9 a.m.', 'en', 'Doors open at nine A M.'],
    ['It starts at 10:00.', 'en', "It starts at ten o'clock."],
    ['See you on March 15, 2027.', 'en', 'See you on March fifteenth, twenty twenty-seven.'],
    ['See you on 15 March.', 'en', 'See you on the fifteenth of March.'],
    ['It was built in 1995.', 'en', 'It was built in nineteen ninety-five.'],
    ['It rose 40%.', 'en', 'It rose forty percent.'],
    ['Go to the 3rd floor.', 'en', 'Go to the third floor.'],
    ['We are 143 neighbors.', 'en', 'We are one hundred forty-three neighbors.'],
    ['It weighs 3.5 kilos.', 'en', 'It weighs three point five kilos.'],
    ['From 1990-2000.', 'en', 'From nineteen ninety to two thousand.'],
    ['On 25/12/2026.', 'en', 'On December twenty-fifth, twenty twenty-six.'],
    // Portuguese
    ['A entrada custa 25 dólares.', 'pt', 'A entrada custa vinte e cinco dólares.'],
    ['Custa R$ 30.', 'pt', 'Custa trinta reais.'],
    ['Custa R$ 1.250,50.', 'pt', 'Custa mil duzentos e cinquenta reais e cinquenta centavos.'],
    ['Começa às 10:30.', 'pt', 'Começa às dez e meia.'],
    ['À 1:00.', 'pt', 'À uma em ponto.'],
    ['Às 2:15.', 'pt', 'Às duas e quinze.'],
    ['Às 18h.', 'pt', 'Às dezoito horas.'],
    ['Em 15/03/2027.', 'pt', 'Em quinze de março de dois mil e vinte e sete.'],
    ['No 1º de maio.', 'pt', 'No primeiro de maio.'],
    ['Na 3ª vez.', 'pt', 'Na terceira vez.'],
    ['Subiu 40%.', 'pt', 'Subiu quarenta por cento.'],
    ['Somos 143 vizinhos.', 'pt', 'Somos cento e quarenta e três vizinhos.'],
    ['Pesa 3,5 quilos.', 'pt', 'Pesa três vírgula cinco quilos.'],
    ['Nada de números aqui.', 'pt', 'Nada de números aqui.'],
  ];
  for (const [input, lang, out] of cases) {
    it(`${lang}: ${input}`, () => expect(forVoice(input, lang)).toBe(out));
  }

  const refused: [string, 'es' | 'en' | 'pt', string][] = [
    ['We raised 1.250 euros.', 'en', 'Spanish-style thousands in English: 1.25 or 1250?'],
    ['Reunimos 1,250 euros.', 'es', 'English-style thousands in Spanish'],
    ['Juntamos 1,250 reais.', 'pt', 'English-style thousands in Portuguese'],
    ['It weighs 2,5 kilos.', 'en', 'a decimal comma in English'],
    ['Pesa 2.5 kilos.', 'es', 'a decimal point in Spanish'],
    ['On 03/04/2027.', 'en', 'March 4 or April 3'],
    ['Nos vemos el 15/3.', 'es', 'no year: a date or a fraction'],
    ['Come at 25:10.', 'en', 'no such time'],
    ['El 45/13/2020.', 'es', 'no such date'],
    ['Costó 3,555 dólares con $3,5.', 'es', 'ambiguous'],
    ['El 32.º lugar y el 150.º.', 'es', 'ordinal over 99'],
    ['En el año 98.', 'es', 'fine: a plain number'],
  ];
  for (const [input, lang, why] of refused.slice(0, -1)) {
    it(`${lang}: refuses "${input}" (${why})`, () => expect(forVoice(input, lang)).toBeNull());
  }
  it('keeps a plain two-digit number', () => expect(forVoice('En el año 98.', 'es')).toBe('En el año noventa y ocho.'));

  it('never leaves a digit in what it returns', () => {
    const samples = ['1', '12', '123', '1234', '12345', '3:30', '10%', '$5', '7th', '2,000', '1.000', '0,5', '0.5', '1990-2000'];
    for (const lang of ['es', 'en', 'pt'] as const) {
      for (const x of samples) {
        const r = forVoice(`A ${x} b.`, lang);
        if (r !== null) expect(r, `${lang} ${x}`).not.toMatch(/\d/);
      }
    }
  });
});
