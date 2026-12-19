"""Export all events from the phone's Android/Xiaomi Calendar provider to JSON.

Read-only: uses `adb shell content query` on content://com.android.calendar/events.
Recurring weekly events are expanded into individual occurrences up to --horizon
(default 2027-01-24, the end of the current semester) because dayGLANCE events do
not yet support recurrence. All-day events become 00:00-23:59 local spans.

Usage: python scripts/export_xiaomi_calendar.py build/import/xiaomi-calendar.json
"""
import argparse
import datetime as dt
import json
import re
import subprocess
import sys
from pathlib import Path

FIELDS = ['_id', 'title', 'dtstart', 'dtend', 'duration', 'allDay', 'eventLocation',
          'calendar_id', 'rrule', 'eventTimezone', 'description', 'deleted']
ROW_SPLIT = re.compile(r', (?=[A-Za-z_]+=)')


def adb(*args, timeout=60):
    return subprocess.check_output(['adb', *map(str, args)], timeout=timeout).decode('utf-8', 'replace')


def query(uri, projection):
    raw = adb('shell', 'content', 'query', '--user', '0', '--uri', uri, '--projection', ':'.join(projection))
    rows = []
    for line in raw.splitlines():
        if not line.startswith('Row:'):
            continue
        parts = ROW_SPLIT.split(line[len('Row: '):], maxsplit=len(projection))
        record = {}
        for part in parts:
            if '=' in part:
                key, value = part.split('=', 1)
                record[key.strip()] = value
        rows.append(record)
    return rows


def clean(value):
    return None if value in (None, 'NULL', '') else value


def local_datetime(ms):
    return dt.datetime.fromtimestamp(int(ms) / 1000)


def iso_utc(value):
    return value.astimezone(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:00Z')


def all_day_span(start_ms, end_ms):
    start_date = dt.datetime.fromtimestamp(int(start_ms) / 1000, tz=dt.timezone.utc).date()
    end_date = dt.datetime.fromtimestamp(int(end_ms) / 1000, tz=dt.timezone.utc).date() - dt.timedelta(days=1)
    if end_date < start_date:
        end_date = start_date
    start = dt.datetime.combine(start_date, dt.time(0, 0))
    end = dt.datetime.combine(end_date, dt.time(23, 59))
    return iso_utc(start), iso_utc(end)


def duration_seconds(record):
    value = clean(record.get('duration'))
    match = re.fullmatch(r'P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?', value or '')
    if value and match:
        days, hours, minutes, seconds = (int(x or 0) for x in match.groups())
        total = days * 86400 + hours * 3600 + minutes * 60 + seconds
        if total > 0:
            return total
    start, end = clean(record.get('dtstart')), clean(record.get('dtend'))
    if start and end and end.isdigit() and int(end) > int(start):
        return (int(end) - int(start)) // 1000
    return 3600


def parse_until(rrule):
    match = re.search(r'UNTIL=(\d{8}T\d{6}Z)', rrule or '')
    if not match:
        return None
    return dt.datetime.strptime(match.group(1), '%Y%m%dT%H%M%SZ').replace(tzinfo=dt.timezone.utc)


def expand_weekly(record, horizon):
    """Return [(start_iso, end_iso)] for weekly RRULE occurrences within horizon."""
    start = local_datetime(record['dtstart'])
    seconds = duration_seconds(record)
    until = parse_until(record.get('rrule'))
    occurrences = []
    current = start
    # Guard against pathological rules.
    for _ in range(260):
        moment = current
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=dt.timezone.utc)
        # Compare in UTC (start is naive local; attach local timezone via astimezone on naive timestamp is not safe,
        # so compare as local wall-clock).
        stop = until.astimezone().replace(tzinfo=None) if until else None
        if stop and current > stop:
            break
        if current.date() > horizon:
            break
        occurrences.append((iso_utc(current), iso_utc(current + dt.timedelta(seconds=seconds))))
        current = current + dt.timedelta(days=7)
    return occurrences


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('output')
    parser.add_argument('--horizon', default='2027-01-24', help='last date for expanding infinite weekly events')
    args = parser.parse_args()
    horizon = dt.date.fromisoformat(args.horizon)
    calendars = {row.get('_id'): clean(row.get('calendar_displayName')) for row in
                 query('content://com.android.calendar/calendars', ['_id', 'calendar_displayName', 'account_name'])}
    rows = query('content://com.android.calendar/events', FIELDS)
    events, skipped = [], []
    for record in rows:
        if clean(record.get('deleted')) == '1':
            continue
        title = clean(record.get('title'))
        if not title or not clean(record.get('dtstart')):
            skipped.append({'reason': '缺少标题或开始时间', 'record': record})
            continue
        base = {
            'title': title,
            'description': clean(record.get('description')) or '',
            'location': clean(record.get('eventLocation')) or '',
            'calendar': calendars.get(record.get('calendar_id')) or record.get('calendar_id'),
            'allDay': clean(record.get('allDay')) == '1',
        }
        try:
            if base['allDay']:
                start, end = all_day_span(record['dtstart'], record['dtend'])
                events.append({**base, 'start': start, 'end': end, 'recurrence': 'all-day'})
            elif clean(record.get('rrule')):
                rrule = clean(record['rrule'])
                if 'FREQ=WEEKLY' not in rrule:
                    skipped.append({'reason': '暂不支持的非每周重复规则: ' + rrule, 'title': title})
                    continue
                occurrences = expand_weekly(record, horizon)
                for index, (start, end) in enumerate(occurrences):
                    events.append({**base, 'start': start, 'end': end,
                                   'recurrence': f'weekly:{rrule}', 'occurrence': index + 1})
            else:
                start = local_datetime(record['dtstart'])
                end = local_datetime(record['dtend'])
                events.append({**base, 'start': iso_utc(start), 'end': iso_utc(end), 'recurrence': None})
        except Exception as error:  # keep one bad row from aborting the export
            skipped.append({'reason': repr(error), 'title': title})
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps({'source': 'android-calendar-provider', 'generatedAt': dt.datetime.now().isoformat(timespec='seconds'),
                                  'events': events, 'skipped': skipped}, ensure_ascii=False, indent=2), encoding='utf-8')
    print('导出事件', len(events), '条（来源行', len(rows), '）；跳过', len(skipped), '->', output)
    horizon_events = [e for e in events if e['start'][:10] >= dt.date.today().isoformat()]
    print('其中今天及以后', len(horizon_events), '条；最早', min(e['start'] for e in events), '最晚', max(e['start'] for e in events))
    for event in events[:3]:
        print(' 示例:', event['title'], event['start'], '->', event['end'], event['calendar'])


if __name__ == '__main__':
    main()
