# -*- coding: utf-8 -*-
"""
제품 사진 주소 모으기: 이번 크롤링에서 본 다나와 목록 사진의 주소를 images.json 에 합침 (GitHub Pages로 공개)

- 사진 파일은 받지도 올리지도 않고 주소(파일 이름)만 저장. 계산기가 화면에 띄울 때 다나와에서 바로 불러옴
- 입력: crawler/crawl_data/images_found.json (crawl_actions.py 가 만듦: 상품 코드 → 파일 이름)
- 시트에 있는 제품(data.json 의 pcode)만 남김. 이번에 안 보인 제품은 전에 모은 주소를 그대로 둠

파일 모양: {"12377276": "6573…992e.jpg", ...}
  주소 = https://img.danuri.io/catalog-image/<코드 끝 3자리>/<가운데 3자리>/<앞 3자리>/<파일 이름>  (코드는 9자리로 0을 채움)
  파일 이름에 '/'가 있으면 폴더까지 적은 것 (코드와 폴더가 다른 드문 경우)

다나와에 그 제품 사진이 없을 때: images_extra.json 에 직접 적음 (같은 모델의 다른 용량 사진 등)
  키 = 상품 코드 또는 "분류|제품명"(다나와 링크가 없는 제품), 값 = 위와 같은 폴더까지 적은 주소, 'pic/파일'(저장소에 올린 사진), 'https://…'(다른 곳의 사진 주소). 제품이 시트에서 빠지면 images.json 에서도 빠짐
"""
import json
import re
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent
ROOT = BASE.parent
OUT = ROOT / "images.json"
EXTRA = BASE / "images_extra.json"


def merge(found):
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    extra = json.loads(EXTRA.read_text(encoding="utf-8")) if EXTRA.exists() else {}
    data = (ROOT / "data.json").read_text(encoding="utf-8")
    codes = set(re.findall(r"pcode=(\d+)", data))
    if len(codes) < 1000:   # data.json이 비정상이면 건드리지 않음
        print(f"[사진 주소] data.json 상품 코드가 {len(codes)}개뿐 → 그대로 둠")
        return 0
    names = {k: v for k, v in extra.items() if "|" in k and k.split("|", 1)[1] in data}
    new = {c: v for c, v in {**old, **{k: v for k, v in extra.items() if "|" not in k}, **found}.items() if c in codes}
    new.update(names)
    if len(new) < len(old) * 0.8:
        print(f"[사진 주소] {len(old)} → {len(new)}개로 너무 많이 줄어듦 → 그대로 둠")
        return 0
    body = "{\n" + ",\n".join(f'{json.dumps(c, ensure_ascii=False)}:"{new[c]}"' for c in sorted(new, key=lambda k: (0, int(k), "") if k.isdigit() else (1, 0, k))) + "\n}\n"   # 한 줄에 하나씩 (바뀐 줄만 기록에 남게)
    OUT.write_text(body, encoding="utf-8")
    print(f"[사진 주소] {len(new) - len(names)}/{len(codes)}개 + 이름으로 적은 {len(names)}개 (추가 {len(new.keys() - old.keys())}, 바뀜 {sum(1 for c in new if c in old and old[c] != new[c])}, 빠짐 {len(old.keys() - new.keys())})")
    return 0


if __name__ == "__main__":
    f = Path(sys.argv[1]) if len(sys.argv) > 1 else BASE / "crawl_data" / "images_found.json"
    if not f.exists():
        print("[사진 주소] 이번에 모은 주소 없음")
        sys.exit(0)
    sys.exit(merge(json.loads(f.read_text(encoding="utf-8"))))
