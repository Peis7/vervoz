// Ten spoken sentences for the voice test (VOICE.md build steps 1 and 2), the same ten in each language so voices can
// be compared. Numbers, times, dates, prices, percentages and ordinals are already written out as words, as V38
// requires before anything is spoken. The Portuguese is Brazilian (D17).
import type { VoiceLang } from '../manifest';

export const VOICE_SENTENCES_BY_LANG: Record<VoiceLang, readonly string[]> = {
  es: [
    'Buenos días a todos, y muchas gracias por venir hoy a la reunión del barrio.',
    'La charla empieza a las diez y media, y terminamos antes de las doce.',
    'La entrada cuesta veinticinco dólares, pero los niños menores de doce años no pagan.',
    'Este año somos ciento cuarenta y tres vecinos inscritos, casi un cuarenta por ciento más que el año pasado.',
    'La próxima reunión será el jueves quince de marzo, a las seis y cuarto de la tarde.',
    'Si alguien necesita ayuda con el formulario, puede subir a la oficina del tercer piso.',
    'El autobús número treinta y dos sale de la plaza cada veinte minutos.',
    'Hasta ahora hemos reunido mil doscientos cincuenta euros, y todavía nos faltan unos trescientos.',
    '¿Alguien tiene una pregunta antes de pasar al siguiente tema?',
    'Quiero agradecer de corazón a las personas que organizaron la comida, porque sin su ayuda no habríamos podido reunir a tantas familias en una sola tarde, y eso para nosotros significa muchísimo.',
  ],
  en: [
    'Good morning, everyone, and thank you very much for coming to the neighborhood meeting today.',
    'The talk starts at ten thirty, and we will finish before twelve.',
    'Tickets cost twenty-five dollars, but children under twelve get in free.',
    'This year one hundred forty-three neighbors signed up, almost forty percent more than last year.',
    'The next meeting will be on Thursday, March fifteenth, at a quarter past six in the evening.',
    'If anyone needs help with the form, you can go up to the office on the third floor.',
    'Bus number thirty-two leaves the square every twenty minutes.',
    'So far we have raised one thousand two hundred fifty euros, and we still need about three hundred more.',
    'Does anyone have a question before we move on to the next topic?',
    'I want to sincerely thank the people who organized the food, because without their help we could never have brought so many families together in a single afternoon, and that means a great deal to us.',
  ],
  pt: [
    'Bom dia a todos, e muito obrigado por virem hoje à reunião do bairro.',
    'A palestra começa às dez e meia, e terminamos antes do meio-dia.',
    'A entrada custa vinte e cinco dólares, mas crianças menores de doze anos não pagam.',
    'Este ano somos cento e quarenta e três vizinhos inscritos, quase quarenta por cento a mais que no ano passado.',
    'A próxima reunião será na quinta-feira, quinze de março, às seis e quinze da tarde.',
    'Se alguém precisar de ajuda com o formulário, pode subir até o escritório no terceiro andar.',
    'O ônibus número trinta e dois sai da praça a cada vinte minutos.',
    'Até agora arrecadamos mil duzentos e cinquenta euros, e ainda faltam uns trezentos.',
    'Alguém tem uma pergunta antes de passarmos para o próximo assunto?',
    'Quero agradecer de coração às pessoas que organizaram a comida, porque sem a ajuda delas não teríamos conseguido reunir tantas famílias numa só tarde, e isso significa muito para nós.',
  ],
};

/** The Spanish set, as used in step 1. */
export const VOICE_SENTENCES = VOICE_SENTENCES_BY_LANG.es;
