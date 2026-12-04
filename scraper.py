#!/usr/bin/env python3
"""
Scrape the full SIGGRAPH Asia 2026 schedule from sa2026.conference-schedule.org
into a clean, structured JSON dataset (data/schedule.json).

Default mode fetches only the 6 public static schedule files (homepage + 5 daily
snippets) sequentially (~4s, polite rate). Pass --enrich-abstracts to also fetch
full paper abstracts and author affiliations politely with local caching.

Zero third-party dependencies (Python 3 standard library only).
"""

import argparse
import datetime
import html as html_lib
import json
import re
import time
import urllib.request
from pathlib import Path

BASE_URL = "https://sa2026.conference-schedule.org"
DAYS = [
    ("2026-11-30", "Mon 30", "Monday, Nov 30"),
    ("2026-12-01", "Tue 1", "Tuesday, Dec 1"),
    ("2026-12-02", "Wed 2", "Wednesday, Dec 2"),
    ("2026-12-03", "Thu 3", "Thursday, Dec 3"),
    ("2026-12-04", "Fri 4", "Friday, Dec 4"),
]

PASS_TIER_NAMES = {
    "Full Access Supporter",
    "Full Access",
    "Enhanced Access",
    "Exhibit & Experience Access",
    "Trade Exhibitor",
    "Experience Hall Exhibitor",
}

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,text/plain,*/*;q=0.8",
}


def fetch_text(url: str, timeout: int = 20, retries: int = 3) -> str:
    last_err = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8", "ignore")
        except Exception as e:
            last_err = e
            time.sleep(1.0 * (attempt + 1))
    raise last_err


def clean_text(raw_html: str) -> str:
    if not raw_html:
        return ""
    s = re.sub(r"<br\s*/?>", "\n", raw_html, flags=re.I)
    s = re.sub(r"</p>\s*<p[^>]*>", "\n\n", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = html_lib.unescape(s)
    s = s.replace("\xa0", " ")
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in s.splitlines()]
    return "\n".join(ln for ln in lines if ln).strip()


def utc_to_myt(utc_str: str):
    """Parse '2026-12-02T01:00:00Z' -> ('2026-12-02', minutes_from_midnight_MYT)."""
    dt = datetime.datetime.strptime(utc_str, "%Y-%m-%dT%H:%M:%SZ")
    myt = dt + datetime.timedelta(hours=8)
    return myt.strftime("%Y-%m-%d"), myt.hour * 60 + myt.minute


def parse_floor(room: str) -> str:
    if not room:
        return "Other"
    m = re.search(r"Level\s*(\d+M?)", room, re.I)
    if m:
        return f"Level {m.group(1).upper()}"
    if "Lower Level" in room or "Concourse" in room:
        return "Concourse"
    if "Ground" in room:
        return "Ground"
    if "External" in room or "Offsite" in room or "Hotel" in room:
        return "Offsite"
    return "Other"


def parse_people_from_row(fragment: str) -> list:
    people = []
    seen = set()
    for m in re.finditer(
        r'<div class="ll-person([^"]*)"[^>]*>.*?<div class="presenter-name">(.*?)</div>',
        fragment,
        re.S,
    ):
        cls = m.group(1)
        name = clean_text(m.group(2))
        if not name:
            continue
        presenting = ("presenting" in cls.split()) and ("not-presenting" not in cls)
        if name in seen:
            if presenting:
                for p in people:
                    if p["name"] == name:
                        p["presenting"] = True
            continue
        seen.add(name)
        people.append({"name": name, "insts": [], "presenting": presenting})
    return people


def parse_home_lookups(home_html: str):
    ptracks = {}
    for m in re.finditer(r'value="(ptrack\d+)"[^>]*>([^<]+)<', home_html):
        ptracks[m.group(1)] = html_lib.unescape(m.group(2).strip())

    rooms = {}
    for m in re.finditer(r'value="(room\d+)"[^>]*>([^<]+)<', home_html):
        rooms[m.group(1)] = html_lib.unescape(m.group(2).strip())

    return ptracks, rooms


def parse_day_snippet(day_date: str, raw: str, ptrack_map: dict):
    sessions = []
    chunks = re.split(r'(?=<tr class="agenda-item presentation-row)', raw)

    for chunk in chunks[1:]:
        m_tr = re.match(r"<tr([^>]*)>", chunk)
        if not m_tr:
            continue
        attrs = dict(re.findall(r'([a-zA-Z0-9_-]+)="([^"]*)"', m_tr.group(1)))

        psid = attrs.get("psid", "").strip()
        ssid = attrs.get("ssid", "none").strip()
        s_utc = attrs.get("s_utc", "").strip()
        e_utc = attrs.get("e_utc", "").strip()
        if not psid or not s_utc or not e_utc:
            continue

        row_cls = attrs.get("class", "")
        is_primary = "primary-session" in row_cls

        myt_date, start_min = utc_to_myt(s_utc)
        end_date, end_min = utc_to_myt(e_utc)
        if end_date != myt_date:
            end_min += 24 * 60

        slidedown_split = re.split(r'<tr class="[^"]*slots-slidedown[^"]*"[^>]*>', chunk, maxsplit=1)
        header_html = slidedown_split[0]
        slidedown_html = slidedown_split[1] if len(slidedown_split) > 1 else ""

        m_type = re.search(r'class="event-type-name[^"]*">([^<]+)<', header_html)
        ev_type = clean_text(m_type.group(1)) if m_type else "Other"

        m_title = re.search(r'class="presentation-title"[^>]*>(.*?)</span>', header_html, re.S)
        title_html = m_title.group(1) if m_title else ""
        title = clean_text(title_html)

        m_href = re.search(r'href="([^"]+)"', title_html)
        if m_href:
            href = html_lib.unescape(m_href.group(1))
            url = BASE_URL + href if href.startswith("/") else href
        else:
            url = f"{BASE_URL}/?post_type=page&p=16&sess={psid}"

        m_loc = re.search(r'class="presentation-location"[^>]*>(.*?)</span>', header_html, re.S)
        room = clean_text(m_loc.group(1)) if m_loc else ""
        floor = parse_floor(room)

        ptrack_ids = attrs.get("ptracks", "").split()
        topics = []
        pass_tiers = []
        is_key_event = False
        for pt in ptrack_ids:
            label = ptrack_map.get(pt)
            if not label:
                continue
            if label == "Key Event":
                is_key_event = True
            elif label in PASS_TIER_NAMES:
                pass_tiers.append(label)
            else:
                topics.append(label)

        m_spk = re.search(r'<td class="hide-small speaker-td">(.*?)</td>', header_html, re.S)
        header_people = parse_people_from_row(m_spk.group(1)) if m_spk else []

        # Representative image on header row if present
        m_himg = re.search(r'src="(/wp-content/linklings_snippets/representative_images/[^"]+)"', header_html)
        header_image = (BASE_URL + m_himg.group(1)) if m_himg else ""

        chairs = []
        session_desc = ""
        presentations = []

        if slidedown_html:
            m_chairs = re.search(
                r'class="[^"]*session-chair-list[^"]*">(.*?)</span>\s*</div>',
                slidedown_html,
                re.S,
            )
            if m_chairs:
                for cm in re.finditer(r'<div class="presenter-name">(.*?)</div>', m_chairs.group(1), re.S):
                    cname = clean_text(cm.group(1))
                    if cname and cname not in chairs:
                        chairs.append(cname)

            m_sdesc = re.search(r'class="(?:abstract|session-description)"[^>]*>(.*?)</(?:span|div)>', slidedown_html, re.S)
            if m_sdesc:
                session_desc = clean_text(m_sdesc.group(1))

            child_chunks = re.split(r'(?=<tr class="agenda-item")', slidedown_html)
            for idx, cchunk in enumerate(child_chunks[1:], start=1):
                mc_tr = re.match(r"<tr([^>]*)>", cchunk)
                if not mc_tr:
                    continue
                cattrs = dict(re.findall(r'([a-zA-Z0-9_-]+)="([^"]*)"', mc_tr.group(1)))
                c_ssid = cattrs.get("ssid", "").strip()
                c_sutc = cattrs.get("s_utc", s_utc).strip()
                c_eutc = cattrs.get("e_utc", e_utc).strip()
                _, c_smin = utc_to_myt(c_sutc)
                _, c_emin = utc_to_myt(c_eutc)
                if c_emin < c_smin:
                    c_emin += 24 * 60

                m_num = re.search(r'class="presentation-number"[^>]*>(\d+)<', cchunk)
                num = int(m_num.group(1)) if m_num else idx

                m_img = re.search(r'src="(/wp-content/linklings_snippets/representative_images/[^"]+)"', cchunk)
                img_url = (BASE_URL + m_img.group(1)) if m_img else ""

                m_td = re.search(r'class="title-speakers-td"[^>]*>(.*?)(?:</td>|$)', cchunk, re.S)
                td_html = m_td.group(1) if m_td else cchunk
                m_link = re.search(r'<a[^>]*href="([^"]*p=15[^"]*)"[^>]*>(.*?)</a>', td_html, re.S)
                if m_link:
                    chref = html_lib.unescape(m_link.group(1))
                    curl = BASE_URL + chref if chref.startswith("/") else chref
                    ctitle = clean_text(m_link.group(2))
                else:
                    curl = f"{BASE_URL}/?post_type=page&p=15&id={c_ssid}&sess={psid}" if c_ssid else url
                    ctitle = clean_text(re.split(r'<div class="author', td_html)[0])
                    ctitle = re.sub(r"^\d+\s+", "", ctitle)

                c_people = parse_people_from_row(td_html)

                presentations.append({
                    "id": f"{psid}--{c_ssid}" if c_ssid else f"{psid}--{idx}",
                    "presId": c_ssid,
                    "num": num,
                    "startUtc": c_sutc,
                    "endUtc": c_eutc,
                    "startMin": c_smin,
                    "endMin": c_emin,
                    "title": ctitle,
                    "abstract": "",
                    "image": img_url,
                    "presenters": c_people,
                    "institutions": [],
                    "url": curl,
                })

        single_pres_id = ssid if (ssid and ssid != "none") else None
        if not single_pres_id and "p=15&" in url:
            m_id = re.search(r"[?&]id=([^&]+)", url)
            if m_id:
                single_pres_id = m_id.group(1)

        rec_id = f"{day_date}__{psid}"
        sessions.append({
            "id": rec_id,
            "sessionId": psid,
            "calId": f"{psid}--{single_pres_id}" if single_pres_id else psid,
            "date": day_date,
            "startUtc": s_utc,
            "endUtc": e_utc,
            "startMin": start_min,
            "endMin": end_min,
            "title": title,
            "type": ev_type,
            "room": room,
            "floor": floor,
            "chairs": chairs,
            "topics": sorted(set(topics)),
            "passTiers": sorted(set(pass_tiers)),
            "isKeyEvent": is_key_event,
            "isPrimary": is_primary,
            "singlePresId": single_pres_id,
            "abstract": session_desc,
            "image": header_image,
            "presenters": header_people,
            "institutions": [],
            "url": url,
            "presentations": presentations,
        })

    # Disambiguate any duplicate (date, sessionId) entries (e.g., multi-talk Exhibitor Sessions)
    id_counts = {}
    for s in sessions:
        id_counts[s["id"]] = id_counts.get(s["id"], 0) + 1
    used_ids = set()
    for idx, s in enumerate(sessions):
        base_id = s["id"]
        if id_counts[base_id] > 1:
            suffix = s.get("singlePresId") or str(s["startMin"])
            cand = f"{base_id}__{suffix}"
            if cand in used_ids:
                cand = f"{base_id}__{suffix}_{idx}"
            s["id"] = cand
        used_ids.add(s["id"])

    return sessions


def fetch_presentation_detail(pres_id: str, sess_id: str):
    url = f"{BASE_URL}/?post_type=page&p=15&id={pres_id}&sess={sess_id}"
    page = fetch_text(url, timeout=15, retries=2)

    m_abs = re.search(r'<span class="abstract"[^>]*>(.*?)</span>', page, re.S)
    abstract = clean_text(m_abs.group(1)) if m_abs else ""

    m_img = re.search(r'src="(/wp-content/linklings_snippets/representative_images/[^"]+)"', page)
    image = (BASE_URL + m_img.group(1)) if m_img else ""

    presenters = []
    seen_names = set()
    all_insts = []
    seen_insts = set()

    for m_p in re.finditer(
        r'<div class="ll-person([^"]*)"[^>]*>.*?<div class="presenter-name">(.*?)</div>(.*?)(?=<div class="ll-person|</div>\s*</div>\s*</div>|$)',
        page,
        re.S,
    ):
        cls = m_p.group(1)
        name = clean_text(m_p.group(2))
        rest = m_p.group(3)
        if not name:
            continue
        insts = []
        for mi in re.finditer(r'<div class="presenter-institution"[^>]*>(.*?)</div>', rest, re.S):
            iname = clean_text(mi.group(1))
            if iname and iname not in insts:
                insts.append(iname)
            if iname and iname not in seen_insts:
                seen_insts.add(iname)
                all_insts.append(iname)

        presenting = ("presenting" in cls.split()) and ("not-presenting" not in cls)
        if name in seen_names:
            for p in presenters:
                if p["name"] == name:
                    if presenting:
                        p["presenting"] = True
                    for iname in insts:
                        if iname not in p["insts"]:
                            p["insts"].append(iname)
            continue
        seen_names.add(name)
        presenters.append({"name": name, "insts": insts, "presenting": presenting})

    return {
        "abstract": abstract,
        "image": image,
        "presenters": presenters,
        "institutions": all_insts,
    }


def fetch_session_page(sess_id: str):
    url = f"{BASE_URL}/?post_type=page&p=16&sess={sess_id}"
    page = fetch_text(url, timeout=15, retries=2)

    m_desc = re.search(r'<div class="info-section session-description">(.*?)</div>', page, re.S)
    session_desc = ""
    if m_desc:
        raw_desc = re.sub(r'<span class="info-label">.*?</span>', "", m_desc.group(1), flags=re.S)
        session_desc = clean_text(raw_desc)

    chairs = []
    m_ch = re.search(r'class="[^"]*session-chair-list[^"]*">(.*?)</span>\s*</div>', page, re.S)
    if m_ch:
        for cm in re.finditer(r'<div class="presenter-name">(.*?)</div>', m_ch.group(1), re.S):
            cname = clean_text(cm.group(1))
            if cname and cname not in chairs:
                chairs.append(cname)

    embedded_pres = []
    m_cont = re.search(r'<div class="info-section session-contents">(.*?)</table>', page, re.S)
    if m_cont:
        chunks = re.split(r'(?=<tr class="agenda-item")', m_cont.group(1))
        for idx, cchunk in enumerate(chunks[1:], start=1):
            mc_tr = re.match(r"<tr([^>]*)>", cchunk)
            if not mc_tr:
                continue
            cattrs = dict(re.findall(r'([a-zA-Z0-9_-]+)="([^"]*)"', mc_tr.group(1)))
            c_ssid = cattrs.get("ssid", "").strip()
            if not c_ssid or c_ssid == "none":
                m_pid = re.search(r'p=15&(?:amp;)?id=([a-zA-Z0-9_]+)', cchunk)
                c_ssid = m_pid.group(1) if m_pid else ""
            if not c_ssid:
                continue
            c_sutc = cattrs.get("s_utc", "").strip()
            c_eutc = cattrs.get("e_utc", "").strip()
            m_img = re.search(r'src="(/wp-content/linklings_snippets/representative_images/[^"]+)"', cchunk)
            img_url = (BASE_URL + m_img.group(1)) if m_img else ""
            m_link = re.search(r'<a[^>]*href="([^"]*p=15[^"]*)"[^>]*>(.*?)</a>', cchunk, re.S)
            if m_link:
                chref = html_lib.unescape(m_link.group(1))
                curl = BASE_URL + chref if chref.startswith("/") else chref
                ctitle = clean_text(m_link.group(2))
            else:
                curl = f"{BASE_URL}/?post_type=page&p=15&id={c_ssid}&sess={sess_id}"
                ctitle = ""
            c_people = parse_people_from_row(cchunk)
            embedded_pres.append({
                "presId": c_ssid,
                "num": idx,
                "startUtc": c_sutc,
                "endUtc": c_eutc,
                "title": ctitle,
                "image": img_url,
                "presenters": c_people,
                "url": curl,
            })

    return {
        "sessionDesc": session_desc,
        "chairs": chairs,
        "embeddedPres": embedded_pres,
    }


def main():
    parser = argparse.ArgumentParser(description="Scrape SIGGRAPH Asia 2026 schedule into data/schedule.json")
    parser.add_argument("--enrich-abstracts", action="store_true", help="Politely fetch individual presentation abstracts & affiliations")
    parser.add_argument("--delay", type=float, default=0.35, help="Delay in seconds between detail requests when enriching")
    parser.add_argument("--max-enrich", type=int, default=0, help="Optional cap on detail pages to fetch (0 = all)")
    args = parser.parse_args()

    t0 = time.time()
    print("1/3 Fetching homepage lookups...", flush=True)
    home_html = fetch_text(BASE_URL + "/")
    ptrack_map, room_map = parse_home_lookups(home_html)
    print(f"    Loaded {len(ptrack_map)} tracks/tiers, {len(room_map)} rooms", flush=True)

    print("2/3 Fetching & parsing 5 daily static schedule files...", flush=True)
    all_sessions = []
    for day_date, _, _ in DAYS:
        time.sleep(0.3)
        url = f"{BASE_URL}/wp-content/linklings_snippets/wp_program_view_all_{day_date}.txt"
        raw = fetch_text(url, timeout=25)
        day_sessions = parse_day_snippet(day_date, raw, ptrack_map)
        all_sessions.extend(day_sessions)
        n_pres = sum(len(s["presentations"]) for s in day_sessions)
        print(f"    {day_date}: {len(day_sessions)} sessions, {n_pres} child presentations", flush=True)

    data_dir = Path(__file__).parent / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    cache_path = data_dir / "details_cache.json"
    details = {}
    if cache_path.exists():
        try:
            details = json.loads(cache_path.read_text(encoding="utf-8"))
        except Exception:
            details = {}

    if args.enrich_abstracts:
        # Pass A: inspect p=16 session pages for sessions with no singlePresId and no inline presentations
        # (discovers embedded Featured Session / BoF / Workshop talks like sess385 -> FS_105!)
        sess_tasks = []
        seen_sids = set()
        for s in all_sessions:
            sid = s["sessionId"]
            if s["singlePresId"] or s["presentations"] or s["type"] == "General Location" or sid == "sess169":
                continue
            sk = f"SESS|{sid}"
            if sk not in seen_sids and sk not in details:
                seen_sids.add(sk)
                sess_tasks.append((sid, sk))

        if sess_tasks:
            print(f"    Inspecting {len(sess_tasks)} p=16 session pages for embedded talks...", flush=True)
            consecutive_errs = 0
            for i, (sid, sk) in enumerate(sess_tasks, start=1):
                try:
                    details[sk] = fetch_session_page(sid)
                    consecutive_errs = 0
                except Exception as e:
                    consecutive_errs += 1
                    print(f"    Warn session ({i}/{len(sess_tasks)}) {sid}: {e}", flush=True)
                    if consecutive_errs >= 5:
                        print("    Stopping session inspection early to avoid throttling.", flush=True)
                        break
                if i % 20 == 0 or i == len(sess_tasks):
                    cache_path.write_text(json.dumps(details, ensure_ascii=False), encoding="utf-8")
                    print(f"    Inspected {i}/{len(sess_tasks)} session pages ({time.time() - t0:.1f}s)", flush=True)
                time.sleep(args.delay)

    # Apply any cached p=16 session-page discoveries BEFORE Pass B presentation enrichment
    for s in all_sessions:
        sinfo = details.get(f"SESS|{s['sessionId']}")
        if not sinfo:
            continue
        if sinfo.get("chairs") and not s["chairs"]:
            s["chairs"] = sinfo["chairs"]
        emb = sinfo.get("embeddedPres") or []
        if len(emb) == 1 and not s["singlePresId"] and not s["presentations"]:
            ep = emb[0]
            s["singlePresId"] = ep["presId"]
            s["calId"] = f"{s['sessionId']}--{ep['presId']}"
            if ep.get("image") and not s["image"]:
                s["image"] = ep["image"]
            if ep.get("presenters") and not s["presenters"]:
                s["presenters"] = ep["presenters"]
        elif 2 <= len(emb) <= 12 and not s["presentations"]:
            for idx, ep in enumerate(emb, start=1):
                c_sutc = ep.get("startUtc") or s["startUtc"]
                c_eutc = ep.get("endUtc") or s["endUtc"]
                _, c_smin = utc_to_myt(c_sutc)
                _, c_emin = utc_to_myt(c_eutc)
                if c_emin < c_smin:
                    c_emin += 24 * 60
                s["presentations"].append({
                    "id": f"{s['sessionId']}--{ep['presId']}",
                    "presId": ep["presId"],
                    "num": idx,
                    "startUtc": c_sutc,
                    "endUtc": c_eutc,
                    "startMin": c_smin,
                    "endMin": c_emin,
                    "title": ep.get("title") or s["title"],
                    "abstract": "",
                    "image": ep.get("image", ""),
                    "presenters": ep.get("presenters", []),
                    "institutions": [],
                    "url": ep.get("url") or s["url"],
                })
        elif sinfo.get("sessionDesc") and not s["abstract"]:
            extra = f" ({len(emb)} items — see Official Page for full directory)" if len(emb) > 12 else ""
            s["abstract"] = sinfo["sessionDesc"] + extra

    if args.enrich_abstracts:
        detail_tasks = []
        seen_keys = set()
        for s in all_sessions:
            if s["singlePresId"]:
                k = f"{s['singlePresId']}|{s['sessionId']}"
                if k not in seen_keys and k not in details:
                    seen_keys.add(k)
                    detail_tasks.append((s["singlePresId"], s["sessionId"], k))
            for p in s["presentations"]:
                if p["presId"]:
                    k = f"{p['presId']}|{s['sessionId']}"
                    if k not in seen_keys and k not in details:
                        seen_keys.add(k)
                        detail_tasks.append((p["presId"], s["sessionId"], k))

        if args.max_enrich > 0:
            detail_tasks = detail_tasks[: args.max_enrich]

        print(f"    Politely enriching {len(detail_tasks)} presentation detail pages ({len(details)} cached)...", flush=True)
        consecutive_errs = 0
        for i, (pid, sid, k) in enumerate(detail_tasks, start=1):
            try:
                details[k] = fetch_presentation_detail(pid, sid)
                consecutive_errs = 0
            except Exception as e:
                consecutive_errs += 1
                print(f"    Warn ({i}/{len(detail_tasks)}) {pid}: {e}", flush=True)
                if consecutive_errs >= 5:
                    print("    Stopping enrichment early to avoid server throttling.", flush=True)
                    break
            if i % 25 == 0 or i == len(detail_tasks):
                cache_path.write_text(json.dumps(details, ensure_ascii=False), encoding="utf-8")
                print(f"    Enriched {i}/{len(detail_tasks)} ({time.time() - t0:.1f}s)", flush=True)
            time.sleep(args.delay)

    # Merge any cached/enriched details into sessions & presentations
    abs_count = 0
    img_count = 0
    for s in all_sessions:
        sess_insts = []
        seen_sinst = set()

        if s["singlePresId"]:
            info = details.get(f"{s['singlePresId']}|{s['sessionId']}")
            if info:
                if info.get("abstract"):
                    s["abstract"] = info["abstract"]
                if info.get("image") and not s["image"]:
                    s["image"] = info["image"]
                if info.get("presenters"):
                    s["presenters"] = info["presenters"]
                for inst in info.get("institutions", []):
                    if inst not in seen_sinst:
                        seen_sinst.add(inst)
                        sess_insts.append(inst)
        if not s["abstract"]:
            sinfo = details.get(f"SESS|{s['sessionId']}")
            if sinfo and sinfo.get("sessionDesc"):
                s["abstract"] = sinfo["sessionDesc"]

        if s["abstract"]:
            abs_count += 1
        if s["image"]:
            img_count += 1

        for p in s["presentations"]:
            info = details.get(f"{p['presId']}|{s['sessionId']}")
            if info:
                if info.get("abstract"):
                    p["abstract"] = info["abstract"]
                if info.get("image") and not p["image"]:
                    p["image"] = info["image"]
                if info.get("presenters"):
                    p["presenters"] = info["presenters"]
                p["institutions"] = info.get("institutions", [])
                for inst in p["institutions"]:
                    if inst not in seen_sinst:
                        seen_sinst.add(inst)
                        sess_insts.append(inst)
            if p["abstract"]:
                abs_count += 1
            if p["image"]:
                img_count += 1

        s["institutions"] = sess_insts

    all_sessions.sort(key=lambda s: (s["date"], s["startMin"], s["endMin"], s["title"]))

    types = sorted({s["type"] for s in all_sessions if s["type"]})
    topics = sorted({t for s in all_sessions for t in s["topics"]})
    pass_tiers = sorted({t for s in all_sessions for t in s["passTiers"]})
    floor_order = ["Level 1", "Level 1M", "Level 3", "Level 3M", "Level 4", "Concourse", "Ground", "Offsite", "Other"]
    found_floors = {s["floor"] for s in all_sessions if s["floor"]}
    floors = [f for f in floor_order if f in found_floors] + sorted(found_floors - set(floor_order))
    rooms = sorted({s["room"] for s in all_sessions if s["room"]})

    # Capture exact Technical Papers Fast Forward order from sess169 if listed
    ff_order = []
    try:
        ff_html = fetch_text(f"{BASE_URL}/?post_type=page&p=16&sess=sess169", timeout=15, retries=2)
        seen_ff = set()
        for m_ff in re.finditer(r'p=15&(?:amp;)?id=([a-zA-Z0-9_]+)', ff_html):
            pid = m_ff.group(1)
            if pid not in seen_ff:
                seen_ff.add(pid)
                ff_order.append(pid)
        print(f"    Fast Forward (sess169) explicit paper links found: {len(ff_order)}", flush=True)
    except Exception as e:
        print(f"    Fast Forward order lookup skipped: {e}", flush=True)

    output = {
        "meta": {
            "conference": "SIGGRAPH Asia 2026",
            "venue": "Kuala Lumpur Convention Centre (KLCC)",
            "timezone": "Asia/Kuala_Lumpur",
            "utcOffsetMinutes": 480,
            "generatedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "source": BASE_URL + "/",
            "days": [{"date": d, "label": lbl, "full": full} for d, lbl, full in DAYS],
            "types": types,
            "topics": topics,
            "passTiers": pass_tiers,
            "floors": floors,
            "rooms": rooms,
            "fastForwardOrder": ff_order,
            "counts": {
                "sessions": len(all_sessions),
                "presentations": sum(len(s["presentations"]) for s in all_sessions),
                "abstracts": abs_count,
                "images": img_count,
            },
        },
        "sessions": all_sessions,
    }

    out_path = data_dir / "schedule.json"
    out_path.write_text(json.dumps(output, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size_kb = out_path.stat().st_size / 1024
    print(f"3/3 Done in {time.time() - t0:.1f}s! Saved {out_path} ({size_kb:.1f} KB)", flush=True)
    print(
        f"    Totals: {len(all_sessions)} session slots, {output['meta']['counts']['presentations']} child presentations, "
        f"{abs_count} abstracts, {img_count} teaser images",
        flush=True,
    )


if __name__ == "__main__":
    main()
