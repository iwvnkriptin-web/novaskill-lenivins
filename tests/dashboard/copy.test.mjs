import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const markup = await readFile(new URL('../../dashboard/index.html', import.meta.url), 'utf8');
const copy = markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('the report states the approved transition plan and actions', () => {
  for (const phrase of [
    'Поэтапный переход на собственный отдел продаж',
    'Показать рекомендацию',
    'Рост количества заявок и высокая нагрузка в вечерние часы требуют пересмотра организации продаж.',
    'Сформировать внутреннюю команду продаж',
    'Запустить работу внутренней команды параллельно с действующим аутсорсингом.',
    'Обеспечить усиленную обработку заявок с 18:30 до 22:30',
    'Оценить нагрузку в периоды пикового спроса',
    'Оценить необходимость привлечения дополнительных менеджеров в периоды запусков.'
  ]) assert.ok(copy.includes(phrase), phrase);
});

test('the transition plan specifies comparable periods and measurable coverage', () => {
  for (const phrase of [
    'сопоставимые группы заявок за одинаковые периоды',
    'доли ответов за 15 минут и 3 рабочих часа',
    'медиану первого касания',
    'участие менеджеров, диалоги, заказы или внесение денег и полную оплату за 14 дней',
    'полезную трудоёмкость и покрытие вечерних часов и пиков'
  ]) assert.ok(copy.includes(phrase), phrase);
});

test('the report keeps the limits of the staffing recommendation visible', () => {
  assert.ok(copy.includes('Доли вечерних обращений для этого недостаточно.'));
  assert.ok(copy.includes('В ТЗ нет данных о фонде оплаты труда, стоимости подрядчика, среднем чеке, марже и результатах собственной команды.'));
  assert.ok(!copy.includes('Собрать пилот'));
});
