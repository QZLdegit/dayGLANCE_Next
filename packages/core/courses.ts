import {localDay, type Course, type Entry} from './model.ts';

export const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

/** ISO weekday: Monday=1 ... Sunday=7. */
export function weekdayOf(date: string) {
  const day = new Date(date + 'T12:00:00').getDay();
  return day === 0 ? 7 : day;
}

export function startOfWeek(date: string) {
  return shiftDay(date, 1 - weekdayOf(date));
}

export function shiftDay(date: string, days: number) {
  const value = new Date(date + 'T12:00:00');
  value.setDate(value.getDate() + days);
  return localDay(value);
}

export function weekDates(date: string) {
  const monday = startOfWeek(date);
  return Array.from({length: 7}, (_, index) => shiftDay(monday, index));
}

/** Calendar week number (1-based) for a date and a semester week-1 Monday. */
export function semesterWeek(semesterStart: string, date: string) {
  const start = startOfWeek(semesterStart);
  return Math.floor((new Date(date + 'T12:00:00').getTime() - new Date(start + 'T12:00:00').getTime()) / 604800000) + 1;
}

/** Does the date fall into the course's week ranges / odd-even pattern? */
export function weekMatches(course: Course, date: string) {
  if (!course.semesterStart) return true;
  const week = semesterWeek(course.semesterStart, date);
  if (week < 1) return false;
  if (course.weekType === 'odd' && week % 2 === 0) return false;
  if (course.weekType === 'even' && week % 2 === 1) return false;
  if (!course.weeks) return true;
  return course.weeks.split(',').some(range => {
    const [a, b] = range.split('-').map(Number);
    return week >= a && week <= (b ?? a);
  });
}

export function weeksLabel(course: Course) {
  if (!course.weeks) return '';
  const suffix = course.weekType === 'odd' ? '（单周）' : course.weekType === 'even' ? '（双周）' : '';
  return '第' + course.weeks + '周' + suffix;
}

/** The course's occurrence on a calendar date, in the local wall-clock timezone. */
export function occurrence(course: Course, date: string) {
  if (course.deleted || date < course.startDate) return null;
  if (course.effectiveUntil && date > course.effectiveUntil) return null;
  if (weekdayOf(date) !== course.weekday) return null;
  if (!weekMatches(course, date)) return null;
  const start = new Date(date + 'T' + course.startTime + ':00');
  const end = new Date(date + 'T' + course.endTime + ':00');
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || end <= start) return null;
  return {start, end};
}

export interface ScheduleRow {id: string; data: Entry; start: Date; end: Date; label: string}

/** Courses and fixed events share one time-ordered list; tasks keep their own quadrants. */
export function scheduleForDate(items: {id: string; data: Entry}[], date: string): ScheduleRow[] {
  const rows: ScheduleRow[] = [];
  for (const item of items) {
    if (item.data.deleted || item.data.status !== 'pending') continue;
    if (item.data.kind === 'event') {
      const start = new Date(item.data.start), end = new Date(item.data.end);
      if (localDay(start) <= date && localDay(new Date(+end - 1)) >= date) rows.push({...item, start, end, label: '固定事件'});
    } else if (item.data.kind === 'course') {
      const time = occurrence(item.data, date);
      if (time) rows.push({...item, data: item.data, ...time, label: '课程'});
    }
  }
  return rows.sort((a, b) => +a.start - +b.start || a.data.title.localeCompare(b.data.title) || a.id.localeCompare(b.id));
}

export function makeCourse(title: string, startDate: string, weekday: number, startTime = '08:00', endTime = '09:40', effectiveUntil: string | null = null): Course {
  return {kind: 'course', title: title.trim(), startDate, effectiveUntil, weekday, startTime, endTime,
    start: null, end: null, due: null, deleted: false, status: 'pending', importance: 'important',
    description: '', location: '', teacher: '', sources: []};
}

/** Week-1 Monday used by the course editor when a course has no explicit semester anchor. */
export function defaultSemesterStart(course: Course | undefined, fallback: string) {
  return course?.semesterStart ?? startOfWeek(course?.startDate ?? fallback);
}

export function courseSummary(course: Course) {
  return WEEKDAYS[course.weekday - 1] + ' ' + course.startTime + '–' + course.endTime;
}

// Same six teaching blocks as the school timetable importer. Preserve the
// actual times on each card, including single periods and custom slots.
export const blocks = [
 ['上午 1','08:25','10:00'],['上午 2','10:20','11:55'],
 ['下午 1','14:30','16:05'],['下午 2','16:25','18:00'],
 ['晚上 1','18:50','20:25'],['晚上 2','20:30','22:05']
] as const;
export function courseRow(start:string){
 return blocks.reduce((row,block,i)=>start>=block[1]?i:row,0);
}
