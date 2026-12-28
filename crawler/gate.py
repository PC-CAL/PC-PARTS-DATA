"""크롤링을 지금 돌릴지 정함 (12/27)
GitHub 예약 실행이 20분~7시간씩 들쭉날쭉 늦어져서, 예약을 앞쪽에 여러 개 걸어 두고 때가 된 뒤 처음 도착한 것만 크롤링한다.
  하루 두 번: 아침분은 08:30부터, 저녁분은 17:30부터 (한국 시각)
  · 이번 차례의 크롤링이 이미 끝났으면 건너뜀
  · 3시간 안에 시도한 적이 있으면(실패·진행 중 포함) 건너뜀 — 다나와가 막았을 때 계속 두드리지 않게
  · 직접 실행·차단 재시도는 항상 진행
  · 일부 카테고리만 돌려 성공한 실행은 끝난 것으로도 시도한 것으로도 세지 않음 (12/28: 15:59 수랭만 돌린 것 때문에 17:50 예약이 밀림)
"""
import datetime as d
import json
import os
import urllib.request

KST = d.timezone(d.timedelta(hours=9))
SLOTS = ((8, 30), (17, 30))
RETRY_H = 3


def slot_start(now):
    c = [now.replace(hour=h, minute=m, second=0, microsecond=0) - d.timedelta(days=k) for k in (0, 1) for h, m in SLOTS]
    return max(x for x in c if x <= now)


def decide(now, last_ok, last_try):
    """now·last_ok(마지막 성공)·last_try(마지막 시도 시작) → (진행 여부, 이유)"""
    s = slot_start(now)
    f = lambda x: x.strftime('%m/%d %H:%M') if x else '모름'
    if last_ok and last_ok >= s:
        return False, f'이번 차례({f(s)}~)는 {f(last_ok)}에 끝남'
    if last_try and now - last_try < d.timedelta(hours=RETRY_H):
        return False, f'{f(last_try)}에 시도함, {RETRY_H}시간 안이라 건너뜀'
    return True, f'이번 차례({f(s)}~) 크롤링 전, 마지막 성공 {f(last_ok)}'


def partial_ok(r):
    return str(r.get('display_title') or '').startswith('일부 크롤링') and r['status'] == 'completed' and r['conclusion'] == 'success'


def main():
    if os.environ.get('EVENT') != 'schedule':
        return True, '직접 실행'
    repo, me = os.environ['REPO'], os.environ.get('RUN_ID', '')

    def api(p):
        r = urllib.request.Request(f'https://api.github.com/repos/{repo}/{p}', headers={'Authorization': 'Bearer ' + os.environ['GH_TOKEN'], 'Accept': 'application/vnd.github+json'})
        return json.load(urllib.request.urlopen(r, timeout=30))
    t = lambda x: d.datetime.fromisoformat(x.replace('Z', '+00:00')).astimezone(KST)
    now = d.datetime.now(KST)
    ok = [t(c['commit']['committer']['date']) for c in api('commits?sha=csv&per_page=20') if c['commit']['message'].startswith('다나와 가격')]
    tries = [t(r['run_started_at']) for r in api('actions/workflows/crawl.yml/runs?per_page=40')['workflow_runs']
             if str(r['id']) != me and not partial_ok(r) and r['status'] != 'queued' and r['status'] != 'pending' and (r['status'] != 'completed' or (t(r['updated_at']) - t(r['run_started_at'])).total_seconds() > 120)]
    return decide(now, max(ok, default=None), max(tries, default=None))


if __name__ == '__main__':
    try:
        run, why = main()
    except Exception as e:   # 확인을 못 하면 정기 시각 근처에서만 진행
        h = d.datetime.now(KST).hour
        run, why = h in (9, 10, 18, 19), f'확인 실패({type(e).__name__})'
    print(('진행: ' if run else '건너뜀: ') + why)
    with open(os.environ.get('GITHUB_OUTPUT', os.devnull), 'a') as f:
        f.write(f'run={int(run)}\n')
