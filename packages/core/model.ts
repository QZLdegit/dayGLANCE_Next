export type Deadline = null | { precision: 'unknown'; raw: string }
  | { precision: 'date' | 'minute'; value: string; zone: string };
export interface Source { id: string; job: string; input: string; name: string; excerpt: string; recognizedAt: string }
interface Fields {
  description?: string; location?: string; teacher?: string; completedAt?: string|null;
  title: string; startDate: string; status: 'pending' | 'completed' | 'canceled';
  importance: 'important' | 'not_important'; due: Deadline; deleted: boolean; sources: Source[];
}
export type Task = Fields & {kind: 'task'; start: null; end: null};
export type Event = Fields & {kind: 'event'; start: string; end: string};
// A course is a weekly repeating fixed engagement. `startDate` is the first
// effective day; `effectiveUntil` (inclusive, optional) bounds the semester.
// Courses are derived into the daily schedule instead of creating one record per day.
export type Course = Fields & {kind: 'course'; start: null; end: null; due: null;
  weekday: number; startTime: string; endTime: string; effectiveUntil: string | null;
  // Weekly recurrence refinements. Optional so every previously saved course keeps
  // its "every week inside startDate..effectiveUntil" meaning.
  weekType?: 'all' | 'odd' | 'even';
  weeks?: string;            // e.g. "2-5,10-18"; empty/absent means every week in range
  semesterStart?: string};   // Monday of calendar week 1 (YYYY-MM-DD)
export type Entry = Task | Event | Course;

export function check(value: unknown, message: string): asserts value {
  if (!value) throw Error(message);
}
export const uuid = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);
function keys(value: object, allowed: string[]) {
  check(Object.keys(value).sort().join('|') === allowed.sort().join('|'), '无法识别的数据字段');
}
export function day(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const date = new Date(s);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0,10) === s;
}
function minute(s: unknown) {
  return typeof s === 'string' && day(s.slice(0,10)) && /^.{10}T([01]\d|2[0-3]):[0-5]\d:00Z$/.test(s);
}
const clock = (s: unknown) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
export function validate(data: Entry) {
  check(['task','event','course'].includes(data.kind),'事务类型无效');
  const {description,location,teacher,completedAt,...legacy}=data;
  for(const value of [description,location,teacher]) check(value===undefined || typeof value==='string','文字字段无效');
  check(completedAt==null || typeof completedAt==='string' && Number.isFinite(Date.parse(completedAt)), '完成时间无效');
  if (data.kind === 'course') {
    const allowed = ['title','kind','startDate','importance','status','start','end','due','deleted','sources','weekday','startTime','endTime','effectiveUntil','weekType','weeks','semesterStart'];
    check(Object.keys(legacy).every(key => allowed.includes(key)), '无法识别的数据字段');
    if (data.weekType !== undefined) check(['all','odd','even'].includes(data.weekType), '周次类型无效');
    if (data.weeks !== undefined && data.weeks !== '') {
      check(typeof data.weeks === 'string' && /^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/.test(data.weeks), '上课周次格式无效');
      const values = data.weeks.split(',').flatMap(range => { const [a, b] = range.split('-').map(Number); const end = b ?? a; check(a >= 1 && end <= 60 && end >= a, '上课周次范围无效'); return Array.from({length: end - a + 1}, (_, i) => a + i); });
      check(values.length > 0 && new Set(values).size === values.length, '上课周次重复或为空');
    }
    if (data.semesterStart !== undefined) check(day(data.semesterStart), '学期第1周日期无效');
    check(Number.isInteger(data.weekday) && data.weekday>=1 && data.weekday<=7, '星期无效');
    check(clock(data.startTime) && clock(data.endTime) && data.endTime > data.startTime, '课程结束时间须晚于开始时间');
    check(data.effectiveUntil === null || day(data.effectiveUntil), '课程结束日期无效');
    check(data.effectiveUntil === null || data.effectiveUntil >= data.startDate, '课程结束日期不能早于开始日期');
    check(data.start === null && data.end === null && data.due === null, '课程时段无效');
    check(data.status === 'pending', '课程状态无效');
  } else keys(legacy, ['title','kind','startDate','importance','status','start','end','due','deleted','sources']);
  check(typeof data.title === 'string' && data.title.trim() && typeof data.deleted === 'boolean', '请填写事务标题');
  check(day(data.startDate), '开始日期无效');
  check(['pending','completed','canceled'].includes(data.status), '事务状态无效');
  check(['important','not_important'].includes(data.importance), '重要性无效');
  if (data.kind === 'event') check(minute(data.start) && minute(data.end) && data.end > data.start,'安排的结束时间须晚于开始时间');
  else if (data.kind === 'task') check(data.start === null && data.end === null,'事务类型或时段无效');
  if (data.due !== null) {
    const d = data.due;
    if (d.precision === 'unknown') {
      keys(d,['precision','raw']); check(typeof d.raw === 'string','缺少待核实文字');
    } else {
      keys(d,['precision','value','zone']);
      check(typeof d.zone === 'string' && d.zone.length, '缺少时区');
      new Intl.DateTimeFormat('en',{timeZone:d.zone});
      check(d.precision === 'date' ? day(d.value) : d.precision === 'minute' && minute(d.value),'截止时间无效');
    }
  }
  check(Array.isArray(data.sources), '来源应为列表');
  check(new Set(data.sources.map(s => s.id)).size === data.sources.length,'来源标识重复');
  for (const s of data.sources) {
    keys(s,['id','job','input','name','excerpt','recognizedAt']);
    check(uuid(s.id) && Object.values(s).every(v => typeof v === 'string' && v.trim()) && Number.isFinite(Date.parse(s.recognizedAt)), '来源信息不完整');
  }
  return data;
}

export function localDay(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}
export function displayDue(d: Deadline): string {
  if (!d) return '无截止时间';
  if (d.precision === 'unknown') return '待核实 · '+d.raw;
  if (d.precision === 'date') return d.value;
  return new Intl.DateTimeFormat('zh-CN',{timeZone:d.zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(d.value))+' · '+d.zone;
}
export function makeTask(title: string, startDate: string, due: Deadline, excerpt: string): Task {
  return {kind:'task', title:title.trim(), startDate, due, start:null, end:null, deleted:false, status:'pending', importance:'important',
    sources:excerpt.trim() ? [{id:crypto.randomUUID(),job:crypto.randomUUID(),input:'A',name:'手动录入',excerpt,recognizedAt:new Date().toISOString()}] : []};
}
