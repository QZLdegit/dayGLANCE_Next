"""Parse the school's saved 教学安排表 .xls (actually a GBK HTML page) into JSON.

The exported file is an HTML table with one cell per weekday/time block. Each
course entry inside a cell looks like:

    示例课程
    示例教师
    2-5,10-18[5-6]
    教学楼101

Week spec: comma separated week numbers/ranges, optional 单/双 marker.
Period spec: [start-end] periods 1-12.  Location may be missing (rendered as 未排课).

Usage:
  python scripts/parse_schedule_xls.py <exported.xls> build/import/courses.json
"""
import argparse
import json
import re
import sys
from pathlib import Path

from lxml import html as LH

# Clock times of periods 1-12, taken from the same school timetable app.
PERIODS = {
    1: ('08:25', '09:10', 1), 2: ('09:15', '10:00', 1),
    3: ('10:20', '11:05', 2), 4: ('11:10', '11:55', 2),
    5: ('14:30', '15:15', 3), 6: ('15:20', '16:05', 3),
    7: ('16:25', '17:10', 4), 8: ('17:15', '18:00', 4),
    9: ('18:50', '19:35', 5), 10: ('19:40', '20:25', 5),
    11: ('20:30', '21:15', 6), 12: ('21:20', '22:05', 6),
}
WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
WEEK_SPEC = re.compile(r'^([\d,\-]+)\s*(单|双)?$')
PERIOD_SPEC = re.compile(r'\[(\d{1,2})(?:-(\d{1,2}))?\]')


def decode(raw: bytes) -> str:
    for encoding in ('gbk', 'utf-8'):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise SystemExit('无法解码安排表（不是 GBK/UTF-8 文本）')


def find_table(doc):
    for table in doc.xpath('//table'):
        rows = table.xpath('.//tr')
        if len(rows) == 7 and any('星期一' in ' '.join(cell.itertext()) for cell in rows[0].xpath('./td|./th')):
            return table
    raise SystemExit('未找到 7 行周课表')


def parse_entry(div, day: int, block_periods: tuple[int, int]):
    lines = [text.strip() for text in div.xpath('.//text()') if text.strip()]
    if not lines:
        return None
    title = lines[0]
    week_index = next((i for i, line in enumerate(lines[1:], start=1) if PERIOD_SPEC.search(line)), None)
    if week_index is None:
        return None
    week_line = lines[week_index]
    teacher = ' '.join(lines[1:week_index]).replace('\u2002', ' ').strip()
    location = ' '.join(lines[week_index + 1:]).replace('\u2002', ' ').strip()
    period = PERIOD_SPEC.search(week_line)
    start_period = int(period.group(1))
    end_period = int(period.group(2) or start_period)
    if start_period not in PERIODS or end_period not in PERIODS or end_period < start_period:
        raise SystemExit('节次超出范围: ' + week_line)
    week_part = WEEK_SPEC.match(PERIOD_SPEC.sub('', week_line).strip())
    if not week_part:
        raise SystemExit('无法解析周次: ' + week_line)
    weeks = re.sub(r'\s+', '', week_part.group(1))
    week_type = {'单': 'odd', '双': 'even'}.get(week_part.group(2) or '', 'all')
    return {
        'title': title,
        'teacher': teacher,
        'location': location or '未排课',
        'day': day,
        'weekday': WEEKDAYS[day - 1],
        'startPeriod': start_period,
        'endPeriod': end_period,
        'startTime': PERIODS[start_period][0],
        'endTime': PERIODS[end_period][1],
        'weeks': weeks,
        'weekType': week_type,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('input')
    parser.add_argument('output')
    args = parser.parse_args()
    source = Path(args.input)
    document = LH.fromstring(decode(source.read_bytes()))
    table = find_table(document)
    rows = table.xpath('.//tr')
    blocks = {}
    for index, row in enumerate(rows[1:], start=1):
        blocks[index] = (2 * index - 1, 2 * index)  # row1 -> periods 1-2 ... row6 -> 11-12
    courses = []
    for row_index, row in enumerate(rows[1:], start=1):
        cells = row.xpath('./td|./th')
        # Rows whose 上午/下午 label uses rowspan have fewer leading cells, so the
        # seven weekday columns are always the last seven cells of the row.
        offset = len(cells) - 7
        for cell_index, cell in enumerate(cells):
            day = cell_index - offset + 1
            if day < 1 or day > 7:
                continue
            for span in cell.xpath('.//span[@class="xkinfo"]'):
                for div in span.xpath('./div'):
                    entry = parse_entry(div, day, blocks[row_index])
                    if entry:
                        courses.append(entry)
    courses.sort(key=lambda item: (item['day'], item['startPeriod'], item['title']))
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps({'courses': courses}, ensure_ascii=False, indent=2), encoding='utf-8')
    print('解析课程时段', len(courses), '条 ->', output)
    from collections import Counter
    print('课程门数', len({(c['title'], c['teacher']) for c in courses}))
    print('周次类型', dict(Counter(c['weekType'] for c in courses)))
    for course in courses[:5]:
        print(' 示例:', course['weekday'], course['startTime'] + '-' + course['endTime'], course['title'], course['weeks'], course['weekType'], course['location'])


if __name__ == '__main__':
    main()
