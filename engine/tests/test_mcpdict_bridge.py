"""Unit tests for the zero-bundled local read-only MCPDict bridge."""
from __future__ import annotations

import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
import zipfile

ENGINE_DIR = Path(__file__).resolve().parents[1]
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from mcpdict_bridge import (  # noqa: E402
    APK_DB_MEMBER,
    CLEANER_VERSION,
    McpDictBridge,
    _validate_local_file_path,
    extract_reading_tags_from_note,
    normalize_mcpdict_cell,
    normalize_mcpdict_item_cell,
)


def _create_synthetic_mcpdict_db(db_path: Path) -> None:
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute(
            """
            CREATE TABLE info (
                "語言" TEXT,
                "簡稱" TEXT,
                "地點" TEXT,
                "地圖集二分區" TEXT,
                "音典分區" TEXT,
                "聲調" TEXT,
                "字表來源" TEXT,
                "參考文獻" TEXT,
                "字數" INTEGER
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE mcpdict (
                "漢字" TEXT,
                "shh" TEXT,
                "csl" TEXT,
                "nanc" TEXT,
                "fkq" TEXT,
                "廣韻" TEXT,
                "中原音韻" TEXT,
                "中唐" TEXT,
                "鄭張上古" TEXT,
                "白－沙上古" TEXT
            )
            """
        )
        sh_tones = json.dumps({"1": ["53", "阴平"], "5": ["34", "阴去"], "7": ["55", "阴入"]})
        cs_tones = json.dumps({"1": ["33", "阴平"], "2": ["13", "阳平"], "6": ["24", "入声"]})
        jy_tones = json.dumps({"1": ["33", "阴平"], "2": ["35", "阳平"], "3": ["214", "上声"], "4": ["51", "去声"]})
        conn.executemany(
            'INSERT INTO info ("語言","簡稱","地點","地圖集二分區","音典分區","聲調","字表來源","參考文獻","字數") VALUES (?,?,?,?,?,?,?,?,?)',
            [
                ("上海話", "shh", "上海市", "吳語－太湖片", "兩浙－蘇滬嘉－上海", sh_tones, "合成測試吳語表", "合成文獻A", 12000),
                ("長沙話", "csl", "湖南省 長沙市", "湘語－長益片", "湖湘－長益－長沙", cs_tones, "合成測試湘語表", "合成文獻B", 8000),
                ("直接五度調方言", "nanc", "江西省 南昌市", "贛語－昌都片", "大江－贛語－南昌", "", "合成直寫調值表", "合成文獻C", 4000),
                ("字書反切測試", "fkq", "", "字書", "字典－反切", "", "合成漢字反切字書", "合成文獻D", 5000),
                ("廣韻", "廣韻", "切韻音系", "歷史音", "歷史音－中古切韻", "", "切韻音系合成測試", "CC0 廣韻測試", 19000),
                ("中原音韻", "中原音韻", "元代北曲官話", "歷史音", "歷史音－中原音韻", jy_tones, "中原音韻合成測試", "中原音韻文獻", 5800),
                ("中唐", "中唐", "中唐韻圖", "歷史音", "歷史音－中唐韻圖", "", "中唐韻圖合成測試", "中唐文獻", 3500),
                ("鄭張上古", "鄭張上古", "上古漢語", "歷史音", "歷史音－上古", "", "鄭張上古合成測試", "上古音系", 15000),
                ("白－沙上古", "白－沙上古", "上古漢語", "歷史音", "歷史音－上古", "", "白沙2014合成測試", "Baxter-Sagart", 4900),
            ],
        )

        # Construct a 24-slot synthetic GY value: 0..3 romans, 4..17 IPA/reconstructions, 18 desc, 19..22, 23 fanqie
        gy_slots = [
            "sjwix", "sywijX", "sjwii2", "syii2",
            "ɕwi˧˥", "ɕi̯wi˧˥", "ɕjwi˧˥", "ɕiwi˧˥", "ɕiwi˧˥", "ɕjwiə˧˥",
            "ɕwiX", "ɕjwiX", "ɕwiX", "ɕwiX",
            "ɕwiq", "ɕwiq", "ɕwiq", "ɕwiq",
            "書脂合三上", "止", "合三止書", "旨", "旨", "式軌",
        ]
        gy_water = "/".join(gy_slots)

        conn.execute(
            'INSERT INTO mcpdict ("漢字","shh","csl","nanc","fkq","廣韻","中原音韻","中唐","鄭張上古","白－沙上古") VALUES (?,?,?,?,?,?,?,?,?,?)',
            (
                "水",
                "sɿ5, bɦa1(白讀), niᶻ1",
                "ɕy33-",
                "ɕy35, ma213",
                "式軌切",
                gy_water,
                "ʂɿ3/ʂui3/ʂuei3/ʂuei3/ʂyj3",
                "ɕwi2/ɕwi2",
                "*hljwiʔ",
                "*s.turʔ",
            ),
        )
        conn.execute(
            'INSERT INTO mcpdict ("漢字","shh","csl","nanc","fkq","廣韻","中原音韻","中唐","鄭張上古","白－沙上古") VALUES (?,?,?,?,?,?,?,?,?,?)',
            (
                "百",
                "pak7, mo0",
                "pəʔ6",
                "pak55, dzɦak11",
                "博陌切",
                "p/p/p/p/pɐk/pʰɐk/pɐk/pɐk/pɐk/pɐk/pæk/pɐk/pɐk/pɐk/pæk/pæk/pæk/pæk/幫陌二開入/梗/開二梗幫/陌/陌/博陌",
                "**pai3/pai3/pai3/pai3/pai3**",
                "pak4/pak4",
                "*praːɡ",
                "*pˤrak",
            ),
        )
        conn.execute(
            'INSERT INTO mcpdict ("漢字","shh","csl","nanc","fkq","廣韻","中原音韻","中唐","鄭張上古","白－沙上古") VALUES (?,?,?,?,?,?,?,?,?,?)',
            (
                "馬",
                "ma1(33), z̩1=",
                "ma6",
                "ma55, p'a35",
                "莫下切",
                "m/m/m/m/ma/ma/ma/ma/ma/mæ/ma/ma/ma/ma/mæ/mæ/mæ/mæ/明麻二開上/假/開二假明/馬/馬/莫下",
                "ma3/ma3/ma3/ma3/ma3",
                "ma2/ma2",
                "*mraːʔ",
                "*mˤraʔ",
            ),
        )
        conn.commit()
    finally:
        conn.close()


def _create_synthetic_apk(apk_path: Path, db_path: Path) -> None:
    with zipfile.ZipFile(apk_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.write(db_path, APK_DB_MEMBER)


class McpDictBridgeTest(unittest.TestCase):
    def test_normalization_9_steps_and_direct_digits(self) -> None:
        tones = {
            "1": ("53", "阴平"),
            "0": ("0", "轻声"),
            "6": ("66", "调值六钳位"),
            "7": ("55-33", "阴入"),
            "8": ("21/23", "阳入"),
        }
        # Step 1 & 2 & 4: tone key, outer note, sandhi paren, variant order
        res = normalize_mcpdict_cell("sɿ1+, bɦa1(白讀), sɿ1?", tones)
        self.assertEqual([r["ipa"] for r in res], ["bʱa˥˧", "sɿ˥˧", "sɿ˥˧"] if False else ["bʱa˥˧", "sɿ˥˧"])
        self.assertIn("白讀", res[0]["note"])
        self.assertIn("原式:bɦa1(白讀)", res[0]["note"])

        # Step 4: direct multi-digit Chao tones without tones_map, plus clamp 6->˥ & invalid 99 reject
        direct = normalize_mcpdict_cell("ni35, ma213, pa6, bad99", None)
        self.assertEqual([r["ipa"] for r in direct], ["ni˧˥", "ma˨˩˧", "pa˥"])
        self.assertIn("原调值:6", direct[2]["note"])

        # Neutral 0, unreleased stops -ptk->̚, ʔ̚->ʔ, unregistered superscript strip, sinological symbols
        res2 = normalize_mcpdict_cell("pak7, bəʔ6, niᶻ1, dzɦa1, z̩1=, p'a55", {**tones, "55": ("55", "直调")})
        ipas = [r["ipa"] for r in res2]
        self.assertIn("pak̚˥˥", ipas)
        self.assertIn("bəʔ˥˥", ipas)
        self.assertIn("ni˥˧", ipas)
        self.assertIn("dzʱa˥˧", ipas)
        self.assertIn("ɿ˥˧", ipas)
        self.assertIn("pʰa˥˥", ipas)

        # Trailing Chao sandhi paren preservation
        sandhi = normalize_mcpdict_cell("ma1(33)", tones)
        self.assertEqual(sandhi[0]["ipa"], "ma˥˧")
        self.assertIn("变调:(˧˧)", sandhi[0]["note"])

        # Explicit non-zero tone value mapped under key "0" (e.g. Nanhai Yue diminutive 25) vs empty neutral tone
        tone0_explicit = normalize_mcpdict_cell("ŋ̍0", {"0": ("25", "小稱變調")})
        self.assertEqual(tone0_explicit[0]["ipa"], "ŋ̩˨˥")
        self.assertEqual(tone0_explicit[0]["displayIpa"], "ŋ̍˨˥")
        tone0_neutral = normalize_mcpdict_cell("a0", {"0": ("", "輕聲")})
        self.assertEqual(tone0_neutral[0]["ipa"], "a⁰")

    def test_db_mount_historical_unpack_dedup_probe_and_export(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "mcpdict.db"
            cache_dir = tmp_dir / "cache"
            _create_synthetic_mcpdict_db(db_path)

            bridge = McpDictBridge(cache_dir=cache_dir)
            try:
                status, payload = bridge.mount(str(db_path))
                self.assertEqual(status, 200)
                self.assertTrue(payload["mounted"])
                # 3 dialect rows + 1 FKQ row + 14 GY + 5 ZYYY + 2 ZT + 2 OC = 27
                self.assertEqual(payload["dialectCount"], 27)

                # Catalog with hide_builtin_dups=True keeps upgrades (`白－沙上古`) & new schemes (`李榮`, `鄭張上古`)
                cat = bridge.get_catalog(ipa_only=True, hide_builtin_dups=True, limit=200)
                keys = {item["langKey"] for item in cat["items"]}
                self.assertNotIn("fkq", keys)  # non-IPA metadata filtered out
                self.assertIn("廣韻::7", keys)  # 李榮 (not built-in)
                self.assertNotIn("廣韻::4", keys)  # 高本漢 (exact dup hidden)
                self.assertNotIn("廣韻::10", keys)  # 鄭張中古 (exact dup hidden)
                self.assertIn("鄭張上古", keys)  # Zhengzhang OC upgrade kept even with hide_builtin_dups=True!
                self.assertIn("白－沙上古", keys)  # Sagart upgrade kept even with hide_builtin_dups=True!

                zz_meta = next(i for i in cat["items"] if i["langKey"] == "鄭張上古")
                self.assertEqual(zz_meta["duplicateKind"], "upgrade")
                self.assertEqual(zz_meta["duplicateBuiltinId"], "builtin:ltc-zhengzhang-oc")

                bs_meta = next(i for i in cat["items"] if i["langKey"] == "白－沙上古")
                self.assertEqual(bs_meta["duplicateKind"], "upgrade")
                self.assertEqual(bs_meta["duplicateBuiltinId"], "builtin:ltc-sagart2019-oc")

                # Lookup char '百'
                lu = bridge.lookup_char("百", ipa_only=True, hide_builtin_dups=False, limit=200)
                by_key = {item["langKey"]: item for item in lu["items"]}
                self.assertEqual(by_key["shh"]["readings"][0]["ipa"], "pak̚˥˥")
                self.assertEqual(by_key["廣韻::7"]["readings"][0]["ipa"], "pɐk̚˧")
                self.assertIn("博陌切", by_key["廣韻::7"]["readings"][0]["note"])
                self.assertEqual(by_key["中原音韻::0"]["readings"][0]["ipa"], "pai˨˩˦")
                self.assertIn("入派三聲", by_key["中原音韻::0"]["readings"][0]["note"])
                self.assertEqual(by_key["鄭張上古"]["readings"][0]["ipa"], "praːɡ")
                self.assertEqual(by_key["白－沙上古"]["readings"][0]["ipa"], "pˤrak")
                self.assertEqual(by_key["白－沙上古"]["readings"][0]["displayIpa"], "pˤrak")

                # Regression checks for CLEANER_VERSION=3:
                # 1. msoeg entering-tone uvular `-q` preserved (never corrupted to `ʔ`)
                gy_msoeg_slots = ["/".join(["x"] * 17 + ["sɑq", "心開一唐入", "宕", "開一宕心", "鐸", "鐸", "蘇各"])][0]
                msoeg_res = normalize_mcpdict_item_cell(
                    {"packedKind": "gy", "packedSlot": 17, "historicalKind": "", "tonesMap": {}},
                    gy_msoeg_slots,
                )
                self.assertEqual(msoeg_res[0]["displayIpa"], "sɑq")
                self.assertEqual(msoeg_res[0]["ipa"], "sɑq̚˧")

                # 2. Baxter-Sagart phonetic `(r)` preserved in displayIpa, `Cə.` kept in displayIpa
                bs_lu = normalize_mcpdict_item_cell(
                    {"packedKind": "", "packedSlot": 0, "historicalKind": "baisha", "tonesMap": {}},
                    "Cə．rˤak－s",
                )
                self.assertEqual(bs_lu[0]["displayIpa"], "Cə.rˤak-s")
                self.assertEqual(bs_lu[0]["ipa"], "rˤaks")
                bs_qiu = normalize_mcpdict_item_cell(
                    {"packedKind": "", "packedSlot": 0, "historicalKind": "baisha", "tonesMap": {}},
                    "［g］（r）u",
                )
                self.assertEqual(bs_qiu[0]["displayIpa"], "[ɡ](r)u")
                self.assertEqual(bs_qiu[0]["ipa"], "ɡu")

                # 3. Sole superscript vowel promoted, vowel nasal Vⁿ -> Ṽ, homoglyphs fixed, mid-contour 0 -> ˩
                dial_fix = normalize_mcpdict_cell(
                    "tɕʰʑᵉ1, mæⁿ1, łau1, siǝu1",
                    {"1": ("3204", "阴平")},
                )
                by_disp = {r["displayIpa"]: r["ipa"] for r in dial_fix}
                self.assertEqual(by_disp["tɕʰʑᵉ˧˨˩˦"], "tɕʰʑe˧˨˩˦")
                self.assertEqual(by_disp["mæⁿ˧˨˩˦"], "mæ̃˧˨˩˦")
                self.assertEqual(by_disp["ɬau˧˨˩˦"], "ɬau˧˨˩˦")
                self.assertEqual(by_disp["siəu˧˨˩˦"], "siəu˧˨˩˦")

                # 4. Single-digit unmatched tone key does NOT fabricate flat Chao pitch `˦` when tonesMap is non-empty
                unmatched = normalize_mcpdict_cell("nu4", {"1": ("35", "阴平"), "5": ("24", "去")})
                self.assertEqual(unmatched[0]["ipa"], "nu")
                self.assertIn("未定义调类:4", unmatched[0]["note"])

                # 5. Combining breve short vowels (e.g. Karlgren `pwăt` -> NFC `pwăt`) pass validation
                gy_kg_ba = "/".join(["p"] * 4 + ["pwa\u0306t"] + ["p"] * 13 + ["幫開二山入", "山", "開二山幫", "黠", "黠", "博拔"])
                kg_res = normalize_mcpdict_item_cell(
                    {"packedKind": "gy", "packedSlot": 4, "historicalKind": "", "tonesMap": {}},
                    gy_kg_ba,
                )
                self.assertEqual(len(kg_res), 1)
                self.assertEqual(kg_res[0]["ipa"], "pwăt̚˧")
                # Non-IPA Vietnamese letters (`đ`, `ơ`, `ư`, `ạ`) remain rejected
                self.assertEqual(normalize_mcpdict_cell("đường1", {"1": ("35", "平")}), [])
                self.assertEqual(normalize_mcpdict_cell("mạ1", {"1": ("35", "平")}), [])

                # Export Zhengzhang OC & verify CLEANER_VERSION
                exported = bridge.export_dialect("鄭張上古")
                self.assertEqual(exported["cleanerVersion"], CLEANER_VERSION)
                words = {e["word"]: e for e in exported["entries"]}
                self.assertEqual(words["水"]["ipa"], "l̥jwiʔ")
                self.assertEqual(words["百"]["ipa"], "praːɡ")

                # Export GY 李榮 virtual scheme
                exported_lr = bridge.export_dialect("廣韻::7")
                words_lr = {e["word"]: e for e in exported_lr["entries"]}
                self.assertEqual(words_lr["水"]["ipa"], "ɕiwi˧˥")
            finally:
                bridge.unmount(delete_cache=True)

    def test_apk_async_extraction_cache_reuse_and_windows_handle_release(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "source.db"
            apk_path = tmp_dir / "MCPDict.APK"
            cache_dir = tmp_dir / "cache"
            _create_synthetic_mcpdict_db(db_path)
            _create_synthetic_apk(apk_path, db_path)

            bridge = McpDictBridge(cache_dir=cache_dir)
            try:
                status, _ = bridge.mount(str(apk_path))
                self.assertEqual(status, 202)
                for _ in range(50):
                    st = bridge.status()
                    if st["extraction"]["state"] in ("ready", "error"):
                        break
                    time.sleep(0.05)
                self.assertEqual(bridge.status()["extraction"]["state"], "ready")
                self.assertTrue((cache_dir / "mcpdict.db").is_file())

                # Trigger connection creation via lookup, then reuse cached DB synchronously on 2nd mount
                bridge.lookup_char("水")
                status2, payload2 = bridge.mount(str(apk_path))
                self.assertEqual(status2, 200)
                self.assertTrue(payload2["mounted"])
            finally:
                # Verify all tracked SQLite connections close cleanly so cache file can be deleted on Windows
                bridge.unmount(delete_cache=True)
                self.assertFalse((cache_dir / "mcpdict.db").exists())

    def test_security_guards(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            bridge = McpDictBridge(cache_dir=tmp_dir / "cache")
            with self.assertRaises(ValueError):
                bridge.mount(r"\\server\share\mcpdict.db")
            with self.assertRaises(ValueError):
                bridge.mount("relative/mcpdict.db")
            bad_file = tmp_dir / "bad.db"
            bad_file.write_bytes(b"NOT_SQLITE_HEADER")
            with self.assertRaises(ValueError):
                bridge.mount(str(bad_file))

            # SQL injection / unknown column check in export_dialect
            good_db = tmp_dir / "good.db"
            _create_synthetic_mcpdict_db(good_db)
            bridge.mount(str(good_db))
            try:
                with self.assertRaises(ValueError):
                    bridge.export_dialect('shh" FROM mcpdict; --')
            finally:
                bridge.unmount()

    def test_probe_rejects_pinyin_digrams_and_tone_mismatch(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "probe.db"
            conn = sqlite3.connect(str(db_path))
            try:
                conn.execute(
                    'CREATE TABLE info ("語言" TEXT,"簡稱" TEXT,"地點" TEXT,"地圖集二分區" TEXT,"音典分區" TEXT,"聲調" TEXT,"字數" INTEGER)'
                )
                conn.execute('CREATE TABLE mcpdict ("漢字" TEXT,"py" TEXT,"badtone" TEXT)')
                bad_tones = json.dumps({"1": ["55", "阴平"]})
                conn.executemany(
                    'INSERT INTO info VALUES (?,?,?,?,?,?,?)',
                    [
                        ("普通話拼音測試", "py", "北京", "官話", "官話", "", 100),
                        ("調類失配測試", "badtone", "某地", "官話", "官話", bad_tones, 100),
                    ],
                )
                for idx in range(25):
                    ch = chr(0x4E00 + idx)
                    conn.execute(
                        'INSERT INTO mcpdict VALUES (?,?,?)',
                        (ch, f"zhuang{idx % 4 + 1}, shuang1, qiang2", f"pa{(idx % 7) + 2}"),
                    )
                conn.commit()
            finally:
                conn.close()

            bridge = McpDictBridge(cache_dir=tmp_dir / "cache")
            try:
                status, _ = bridge.mount(str(db_path))
                self.assertEqual(status, 200)
                lu = bridge.lookup_char(chr(0x4E00), ipa_only=False)
                by_key = {item["langKey"]: item for item in lu["items"]}
                self.assertEqual(by_key["py"]["synthTier"], "lookup_only")
                self.assertEqual(by_key["badtone"]["synthTier"], "lookup_only")
            finally:
                bridge.unmount()

    def test_fts5_langs_schema_and_homophone_unpacking(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "fts5.db"
            conn = sqlite3.connect(str(db_path))
            try:
                conn.execute(
                    """
                    CREATE TABLE info (
                        簡稱 TEXT,
                        語言 TEXT,
                        地點 TEXT,
                        音典分區 TEXT,
                        聲調 TEXT,
                        字數 INTEGER
                    )
                    """
                )
                conn.execute("CREATE VIRTUAL TABLE langs USING fts5(字組, 語言, 讀音, 註釋)")
                tones_json = '{"55":["55","","","陰平"],"21":["21","","","陽平"],"53":["53","","","上聲"],"213":["213","","","去聲"]}'
                info_rows = [
                    ("成都話", "成都話", "四川省 成都市", "西南官話", tones_json, 2000),
                    ("雙流話", "雙流話", "四川省 雙流區", "西南官話", tones_json, 1800),
                ]
                for idx in range(18):
                    info_rows.append(
                        (f"點{idx}", f"點{idx}", "四川省", "官話", tones_json, 1200)
                    )
                conn.executemany(
                    "INSERT INTO info VALUES (?,?,?,?,?,?)",
                    info_rows,
                )
                conn.executemany(
                    "INSERT INTO langs(字組, 語言, 讀音, 註釋) VALUES (?,?,?,?)",
                    [
                        ("水 睡", "成都話", "suei53", "homophones"),
                        ("山 刪 衫", "成都話", "san55", "more"),
                        ("好", "成都話", "xau53", "good"),
                        ("天", "成都話", "tʰian55", "sky"),
                        ("地", "成都話", "ti213", "earth"),
                        ("人", "成都話", "zən21", "person"),
                        ("日", "成都話", "zʅ21", "sun"),
                        ("火", "成都話", "xo53", "fire"),
                        ("木", "成都話", "mu21", "wood"),
                        ("金", "成都話", "tɕin55", "gold"),
                        ("土", "成都話", "tʰu53", "soil"),
                        ("風", "成都話", "foŋ55", "wind"),
                        ("雨", "成都話", "y53", "rain"),
                        ("雲", "成都話", "yn21", "cloud"),
                        ("月", "成都話", "ye21", "moon"),
                        ("星", "成都話", "ɕin55", "star"),
                        ("江", "成都話", "tɕiaŋ55", "river"),
                        ("河", "成都話", "xo21", "stream"),
                        ("海", "成都話", "xai53", "sea"),
                        ("湖", "成都話", "xu21", "lake"),
                        ("水", "雙流話", "suei53", ""),
                    ],
                )
                conn.commit()
            finally:
                conn.close()

            bridge = McpDictBridge(cache_dir=tmp_dir / "cache")
            try:
                status, _ = bridge.mount(str(db_path))
                self.assertEqual(status, 200)
                self.assertTrue(bridge._schema["langsIsFts5"])
                lu = bridge.lookup_char("水", ipa_only=False)
                by_key = {item["langKey"]: item for item in lu["items"]}
                self.assertEqual(by_key["成都話"]["readings"][0]["ipa"], "suei˥˧")
                self.assertEqual(by_key["成都話"]["synthTier"], "ipa_ready")

                exp = bridge.export_dialect("成都話")
                words = {e["word"]: e["ipa"] for e in exp["entries"]}
                self.assertEqual(words["睡"], "suei˥˧")
                self.assertEqual(words["刪"], "san˥˥")
            finally:
                bridge.unmount(delete_cache=True)

    def test_cross_thread_lookup_and_unmount_delete_cache_no_windows_lock(self) -> None:
        import threading

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "threaded.db"
            conn = sqlite3.connect(str(db_path))
            try:
                conn.execute(
                    "CREATE TABLE info (簡稱 TEXT, 語言 TEXT, 地點 TEXT, 音典分區 TEXT, 聲調 TEXT, 字數 INTEGER)"
                )
                conn.execute("CREATE VIRTUAL TABLE langs USING fts5(字組, 語言, 讀音, 註釋)")
                conn.execute(
                    "INSERT INTO info VALUES ('蘇州閒話', '蘇州閒話', '江蘇省 蘇州市', '吳語', '{\"55\":[\"55\",\"\",\"\",\"陰平\"]}', 2500)"
                )
                for idx in range(25):
                    ch = chr(0x4E00 + idx)
                    conn.execute("INSERT INTO langs VALUES (?, '蘇州閒話', 'sɿ55', '')", (ch,))
                conn.commit()
            finally:
                conn.close()

            cache_dir = tmp_dir / "cache"
            bridge = McpDictBridge(cache_dir=cache_dir)
            bridge.mount(str(db_path))

            errors: list[Exception] = []

            def worker() -> None:
                try:
                    for idx in range(15):
                        bridge.lookup_char(chr(0x4E00 + (idx % 10)), ipa_only=False)
                except Exception as exc:
                    errors.append(exc)

            threads = [threading.Thread(target=worker) for _ in range(4)]
            for t in threads:
                t.start()
            for t in threads:
                t.join(timeout=5)
            # Cross-thread unmount + cache deletion must succeed cleanly with zero WinError 32 / ProgrammingError
            res = bridge.unmount(delete_cache=True)
            self.assertTrue(res["ok"])
            self.assertEqual(errors, [])
            remaining = [p for p in cache_dir.iterdir()] if cache_dir.exists() else []
            self.assertEqual(remaining, [])

    def test_scan_downloads_bounded_depth_and_priority(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            valid_db = root / "subdir" / "mcpdict_2026.db"
            valid_db.parent.mkdir(parents=True)
            conn = sqlite3.connect(str(valid_db))
            conn.execute("CREATE TABLE info (簡稱 TEXT, 語言 TEXT)")
            conn.execute("INSERT INTO info VALUES ('test', 'test')")
            conn.commit()
            conn.close()

            unrelated_db = root / "other.sqlite"
            conn2 = sqlite3.connect(str(unrelated_db))
            conn2.execute("CREATE TABLE users (id INTEGER)")
            conn2.commit()
            conn2.close()

            too_deep = root / "a" / "b" / "c" / "d" / "deep_mcpdict.db"
            too_deep.parent.mkdir(parents=True)
            conn3 = sqlite3.connect(str(too_deep))
            conn3.execute("CREATE TABLE info (簡稱 TEXT, 語言 TEXT)")
            conn3.commit()
            conn3.close()

            bridge = McpDictBridge(cache_dir=root / "cache")
            res = bridge.scan_downloads(extra_dirs=[root])
            paths = [Path(c["path"]).name for c in res["candidates"]]
            self.assertIn("mcpdict_2026.db", paths)
            self.assertNotIn("other.sqlite", paths)
            self.assertNotIn("deep_mcpdict.db", paths)

    def test_search_ranking_trad_simp_folding_and_lang_keys(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "rank.db"
            conn = sqlite3.connect(str(db_path))
            try:
                conn.execute(
                    "CREATE TABLE info (簡稱 TEXT, 語言 TEXT, 地點 TEXT, 音典分區 TEXT, 地圖級別 INTEGER, 行政區級別 TEXT, 方言島 TEXT, 字數 INTEGER)"
                )
                conn.execute("CREATE VIRTUAL TABLE langs USING fts5(字組, 語言, 讀音, 註釋)")
                conn.executemany(
                    "INSERT INTO info VALUES (?,?,?,?,?,?,?,?)",
                    [
                        ("武漢郊區鄉鎮話", "武漢郊區鄉鎮話", "湖北省 武漢市 黃陂區 某鄉", "西南官話", 4, "鄉", "0", 800),
                        ("武漢話", "武漢話", "湖北省 武漢市", "西南官話", 1, "市", "0", 4000),
                        ("廣州話", "廣州話", "廣東省 廣州市", "粵語", 1, "市", "0", 5000),
                    ],
                )
                for key in ("武漢郊區鄉鎮話", "武漢話", "廣州話"):
                    for idx in range(25):
                        conn.execute("INSERT INTO langs VALUES (?, ?, 'ma55', '')", (chr(0x4E00 + idx), key))
                conn.commit()
            finally:
                conn.close()

            bridge = McpDictBridge(cache_dir=tmp_dir / "cache")
            try:
                bridge.mount(str(db_path))
                cat = bridge.get_catalog(query="武汉", ipa_only=False)
                self.assertGreaterEqual(len(cat["items"]), 2)
                self.assertEqual(cat["items"][0]["langKey"], "武漢話")

                gz_cat = bridge.get_catalog(query="广州", ipa_only=False)
                self.assertGreaterEqual(len(gz_cat["items"]), 1)
                self.assertEqual(gz_cat["items"][0]["langKey"], "廣州話")
                self.assertEqual(bridge._fold_zh("台州"), bridge._fold_zh("臺州"))

                lu = bridge.lookup_char(chr(0x4E00), ipa_only=False, lang_keys=["廣州話"])
                self.assertEqual([i["langKey"] for i in lu["items"]], ["廣州話"])
            finally:
                bridge.unmount(delete_cache=True)

    def test_sourcebook_and_unclassified_not_blacklisted_while_foreign_blocked(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "non_ipa.db"
            conn = sqlite3.connect(str(db_path))
            try:
                conn.execute(
                    "CREATE TABLE info (簡稱 TEXT, 語言 TEXT, 地點 TEXT, 音典分區 TEXT, 地圖集二分區 TEXT, 字表來源 TEXT, 聲調 TEXT, 字數 INTEGER)"
                )
                conn.execute("CREATE VIRTUAL TABLE langs USING fts5(字組, 語言, 讀音, 註釋)")
                conn.executemany(
                    "INSERT INTO info VALUES (?,?,?,?,?,?,?,?)",
                    [
                        ("蘇州閒話", "蘇州閒話", "江蘇省 蘇州市", "不分類", "吳語", "蘇州吳語拼音輸入方案", '{"1":["55","","","陰平"]}', 2500),
                        ("普通話", "普通話", "北京市", "現代標準漢語", "現代標準漢語", "", "{}", 6000),
                        ("日語吳音", "日語吳音", "日本", "域外方音/日語", "域外方音", "", "{}", 4000),
                    ],
                )
                for idx in range(25):
                    ch = chr(0x4E00 + idx)
                    conn.execute("INSERT INTO langs VALUES (?, '蘇州閒話', 'sɿ55', '')", (ch,))
                    conn.execute("INSERT INTO langs VALUES (?, '普通話', 'yi1', '')", (ch,))
                    conn.execute("INSERT INTO langs VALUES (?, '日語吳音', 'ich', '')", (ch,))
                conn.commit()
            finally:
                conn.close()

            bridge = McpDictBridge(cache_dir=tmp_dir / "cache")
            try:
                bridge.mount(str(db_path))
                cat = {i["langKey"]: i for i in bridge.get_catalog(ipa_only=False)["items"]}
                self.assertEqual(cat["蘇州閒話"]["synthTier"], "ipa_ready")
                self.assertEqual(cat["普通話"]["synthTier"], "lookup_only")
                self.assertEqual(cat["日語吳音"]["synthTier"], "lookup_only")
            finally:
                bridge.unmount(delete_cache=True)

    def test_historical_empty_tones_zyyy_mc_oc_slash_and_super_u(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "hist.db"
            conn = sqlite3.connect(str(db_path))
            try:
                conn.execute(
                    "CREATE TABLE info (簡稱 TEXT, 語言 TEXT, 地點 TEXT, 音典分區 TEXT, 聲調 TEXT, 字數 INTEGER)"
                )
                conn.execute("CREATE VIRTUAL TABLE langs USING fts5(字組, 語言, 讀音, 註釋)")
                conn.executemany(
                    "INSERT INTO info VALUES (?,?,?,?,?,?)",
                    [
                        ("中原音韻", "中原音韻", "", "歷史音－近代官話", '{"1a":["","","","陰平"],"1b":["","","","陽平"],"2":["","","","上"],"3":["","","","去"]}', 5000),
                        ("盛唐", "盛唐", "", "歷史音－盛唐", '{"1":["","","","平"],"2":["","","","上"],"3":["","","","去"],"4":["","","","入"]}', 5000),
                        ("鄭張上古", "鄭張上古", "", "歷史音－上古", "{}", 5000),
                        ("杭州", "杭州", "浙江省 杭州市", "吳語", '{"33":["33","","","陰平"]}', 3000),
                    ],
                )
                for idx in range(22):
                    ch = chr(0x4E00 + idx)
                    conn.execute("INSERT INTO langs VALUES (?, '中原音韻', 'kɔŋ1a/kɔŋ1a', '陰平')", (ch,))
                    conn.execute("INSERT INTO langs VALUES (?, '盛唐', 'ka1', '')", (ch,))
                    oc_raw = "kloːmʔ'" if idx == 1 else "qʰlʰiːn/tʰiːn"
                    conn.execute("INSERT INTO langs VALUES (?, '鄭張上古', ?, '')", (ch, oc_raw))
                    conn.execute("INSERT INTO langs VALUES (?, '杭州', 'koᵘ33', '')", (ch,))
                conn.commit()
            finally:
                conn.close()

            bridge = McpDictBridge(cache_dir=tmp_dir / "cache")
            try:
                bridge.mount(str(db_path))
                zy = bridge.lookup_char(chr(0x4E00), ipa_only=False, lang_keys=["中原音韻::0"])["items"][0]
                self.assertEqual(zy["readings"][0]["ipa"], "kɔŋ˧˧")

                st = bridge.lookup_char(chr(0x4E00), ipa_only=False, lang_keys=["盛唐"])["items"][0]
                self.assertEqual(st["readings"][0]["ipa"], "ka˧˧")

                oc = bridge.lookup_char(chr(0x4E00), ipa_only=False, lang_keys=["鄭張上古"])["items"][0]
                oc_ipas = [r["ipa"] for r in oc["readings"]]
                self.assertTrue(all("/" not in i for i in oc_ipas))
                self.assertEqual(len(oc_ipas), 2)

                oc_glottal = bridge.lookup_char(chr(0x4E01), ipa_only=False, lang_keys=["鄭張上古"])["items"][0]
                self.assertEqual(oc_glottal["readings"][0]["ipa"], "kloːmʔ")

                hz = bridge.lookup_char(chr(0x4E00), ipa_only=False, lang_keys=["杭州"])["items"][0]
                self.assertEqual(hz["readings"][0]["ipa"], "kou̯˧˧")
                self.assertEqual(hz["readings"][0]["displayIpa"], "koᵘ˧˧")
            finally:
                bridge.unmount(delete_cache=True)

    def test_validate_local_file_path_rejects_symlink_and_unc(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "real.db"
            db_path.write_bytes(b"")
            with patch.object(Path, "is_symlink", return_value=True):
                with self.assertRaisesRegex(ValueError, "符号链接"):
                    _validate_local_file_path(str(db_path))
            with self.assertRaisesRegex(ValueError, "UNC"):
                _validate_local_file_path(r"\\fileserver\share\mcpdict.db")

    def test_normalize_digraph_affricate_aspiration(self) -> None:
        tone_map = {"55": ("55", "陰平"), "35": ("35", "陽平")}
        self.assertEqual(normalize_mcpdict_cell("ts'a55", tone_map)[0]["ipa"], "tsʰa˥˥")
        self.assertEqual(normalize_mcpdict_cell("tɕ'i55", tone_map)[0]["ipa"], "tɕʰi˥˥")
        self.assertEqual(normalize_mcpdict_cell("tʂ'ɨ35", tone_map)[0]["ipa"], "tʂʰɨ˧˥")

    def test_normalize_post_vocalic_super_velar_nasal_and_syll_dot(self) -> None:
        tone_map = {"1": ("53", "陰平"), "4": ("51", "陽平"), "6": ("213", "陽去")}
        res_coda = normalize_mcpdict_cell("zaᵑ6", tone_map)[0]
        self.assertEqual(res_coda["displayIpa"], "zaᵑ˨˩˧")
        self.assertEqual(res_coda["ipa"], "zaŋ˨˩˧")
        # Prenasalized onset ᵑɡ still strips ᵑ
        res_onset = normalize_mcpdict_cell("ᵑɡa1", tone_map)[0]
        self.assertEqual(res_onset["ipa"], "ɡa˥˧")
        # Literal syll. notation normalizes cleanly to syllabic nasal
        res_syll = normalize_mcpdict_cell("ŋsyll.4", tone_map)[0]
        self.assertEqual(res_syll["displayIpa"], "ŋ̍˥˩")
        self.assertEqual(res_syll["ipa"], "ŋ̩˥˩")
        # NFC nasalized ẽ (U+1EBD) and ỹ (U+1EF9) must not be rejected as Vietnamese script
        res_en = normalize_mcpdict_cell("me\u03036", tone_map)[0]
        self.assertEqual(res_en["ipa"], "mẽ˨˩˧")
        res_yn = normalize_mcpdict_cell("y\u03031", tone_map)[0]
        self.assertEqual(res_yn["ipa"], "ỹ˥˧")

    def test_export_dialect_fts5_operational_error_fallback(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "fts_err.db"
            conn = sqlite3.connect(str(db_path))
            try:
                conn.execute("CREATE TABLE info (簡稱 TEXT, 語言 TEXT, 地點 TEXT, 音典分區 TEXT, 聲調 TEXT, 字數 INTEGER)")
                conn.execute("CREATE VIRTUAL TABLE langs USING fts5(字組, 語言, 讀音, 註釋)")
                conn.execute("INSERT INTO info VALUES ('太原', '太原', '山西省 太原市', '晉語', '{\"11\":[\"11\",\"\",\"\",\"陰平\"]}', 100)")
                conn.execute("INSERT INTO langs VALUES ('水', '太原', 'ʂuei11', '')")
                conn.commit()
            finally:
                conn.close()

            bridge = McpDictBridge(cache_dir=tmp_dir / "cache")
            try:
                bridge.mount(str(db_path))
                real_connect = bridge._open_ro_conn

                class _MatchFailConn:
                    def __init__(self, inner: sqlite3.Connection) -> None:
                        self._inner = inner

                    def execute(self, sql: str, *args):
                        if "MATCH" in sql:
                            raise sqlite3.OperationalError("simulated fts5 MATCH failure")
                        return self._inner.execute(sql, *args)

                    def __getattr__(self, name: str):
                        return getattr(self._inner, name)

                class _Ctx:
                    def __init__(self) -> None:
                        self._inner_ctx = real_connect()

                    def __enter__(self):
                        return _MatchFailConn(self._inner_ctx.__enter__())

                    def __exit__(self, *args):
                        return self._inner_ctx.__exit__(*args)

                with patch.object(bridge, "_open_ro_conn", side_effect=_Ctx):
                    exported = bridge.export_dialect("太原")
                self.assertGreater(len(exported["entries"]), 0)
                self.assertEqual(exported["entries"][0]["word"], "水")
            finally:
                bridge.unmount(delete_cache=True)

    def test_mount_apk_conflict_and_unmount_cancels_cleanly(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_a = tmp_dir / "a.db"
            db_b = tmp_dir / "b.db"
            apk_a = tmp_dir / "A.APK"
            apk_b = tmp_dir / "B.APK"
            _create_synthetic_mcpdict_db(db_a)
            _create_synthetic_mcpdict_db(db_b)
            _create_synthetic_apk(apk_a, db_a)
            _create_synthetic_apk(apk_b, db_b)

            bridge = McpDictBridge(cache_dir=tmp_dir / "cache")
            orig_inspect = bridge._inspect_and_index_db
            entered_a = threading.Event()
            release_a = threading.Event()

            def _slow_inspect_a(dbp: Path):
                entered_a.set()
                release_a.wait(timeout=2.0)
                return orig_inspect(dbp)

            try:
                with patch.object(bridge, "_inspect_and_index_db", side_effect=_slow_inspect_a):
                    st1, _ = bridge.mount(str(apk_a))
                    self.assertEqual(st1, 202)
                    self.assertTrue(entered_a.wait(timeout=2.0))
                # Mount distinct apk_b while apk_a worker is still inspecting; apk_b must win and apk_a must not overwrite it
                release_a.set()
                st2, _ = bridge.mount(str(apk_b))
                self.assertEqual(st2, 202)
                for _ in range(80):
                    cur = bridge.status()
                    if cur["extraction"]["state"] in ("ready", "error"):
                        break
                    time.sleep(0.05)
                cur = bridge.status()
                self.assertEqual(cur["extraction"]["state"], "ready")
                self.assertEqual(Path(cur["sourcePath"]).resolve(), apk_b.resolve())
            finally:
                bridge.unmount(delete_cache=True)

    def test_unmount_delete_cache_records_warning_on_oserror(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "warn.db"
            cache_dir = tmp_dir / "cache"
            _create_synthetic_mcpdict_db(db_path)
            bridge = McpDictBridge(cache_dir=cache_dir)
            bridge.mount(str(db_path))
            orig_unlink = Path.unlink

            def _fail_state_unlink(self_path: Path, *args, **kwargs):
                if self_path.name == "mount-state.json":
                    raise PermissionError("WinError 32 locked")
                return orig_unlink(self_path, *args, **kwargs)

            with patch.object(Path, "unlink", autospec=True, side_effect=_fail_state_unlink):
                st = bridge.unmount(delete_cache=True)
            self.assertFalse(st["mounted"])
            self.assertIn("WinError 32", st["extraction"].get("warning", ""))
            self.assertIn("部分缓存删除受阻", st["extraction"]["message"])
            bridge.unmount(delete_cache=True)

    def test_romanization_rejection_toneless_flag_duplicate_rules_and_probe_cache_version(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "hardened.db"
            cache_dir = tmp_dir / "cache"
            conn = sqlite3.connect(str(db_path))
            try:
                conn.execute(
                    'CREATE TABLE info ("語言" TEXT,"簡稱" TEXT,"地點" TEXT,"地圖集二分區" TEXT,"音典分區" TEXT,"聲調" TEXT,"字表來源" TEXT,"參考文獻" TEXT,"字數" INTEGER)'
                )
                conn.execute(
                    'CREATE TABLE mcpdict ("漢字" TEXT,"香港" TEXT,"高雄" TEXT,"海口" TEXT,"1900梅惠" TEXT,"臺北" TEXT)'
                )
                hk_tones = json.dumps({"1": ["55", "陰平"], "2": ["35", "陰上"], "4": ["11", "陽平"], "6": ["22", "陽去"]})
                kh_tones = json.dumps({"1": ["55", "陰平"], "4": ["3", "陰入"], "7": ["33", "陽去"], "8": ["5", "陽入"]})
                haik_tones = json.dumps({"1": ["23", "陰平"], "2": ["31", "陽平"], "6": ["33", "陽去"]})
                toneless_mh = json.dumps({"1": ["", "陰平"], "3": ["", "上聲"], "5": ["", "去聲"]})
                tp_tones = json.dumps({"1": ["44", "陰平"], "7": ["32", "陰入"]})
                conn.executemany(
                    'INSERT INTO info ("語言","簡稱","地點","地圖集二分區","音典分區","聲調","字表來源","參考文獻","字數") VALUES (?,?,?,?,?,?,?,?,?)',
                    [
                        ("香港粵語標準音", "香港", "香港", "粵語", "粵語", hk_tones, "粵拼字表", "", 15000),
                        ("高雄話", "高雄", "臺灣 高雄", "閩南語", "閩南語", kh_tones, "台羅字表", "", 12000),
                        ("海口話", "海口", "海南 海口", "閩語", "瓊文區", haik_tones, "海口話音檔", "", 8000),
                        ("1900年梅惠客家話", "1900梅惠", "廣東 梅州", "客家話", "客語", toneless_mh, "梅惠無調值表", "", 6000),
                        ("臺北話", "臺北", "臺灣 臺北", "閩南語", "閩語", tp_tones, "臺北單字表", "", 10000),
                    ],
                )
                rows = [
                    ("一", "jat1", "it4", "ɗit1", "it1", "tsit8"),
                    ("二", "ji6", "tshit4", "ɗi6", "ȵi5", "loŋ1"),
                    ("三", "saam1", "tng7", "sa1", "sam1", "sã1"),
                    ("四", "sei3", "ting1", "si6", "si5", "tsʰien2"),
                    ("水", "seoi2", "tsui2", "tsui2", "sui3", "tsui2"),
                    ("人", "jan4", "lang5", "loŋ2", "ŋin1", "laŋ2"),
                    ("話", "waa6", "ue7", "ua6", "va5", "ue7"),
                    ("光", "gwong1", "kng1", "koŋ1", "kɔŋ1", "kɔŋ1"),
                    ("誇", "kwaa1", "khua1", "kua1", "kʰa1", "kʰua1"),
                    ("月", "jyut6", "gueh8", "ŋue1", "ŋiɛt1", "ɡioʔ8"),
                ]
                conn.executemany(
                    'INSERT INTO mcpdict ("漢字","香港","高雄","海口","1900梅惠","臺北") VALUES (?,?,?,?,?,?)',
                    rows,
                )
                conn.commit()
            finally:
                conn.close()

            bridge = McpDictBridge(cache_dir=cache_dir)
            try:
                bridge.mount(str(db_path))
                with bridge._open_ro_conn() as ro:
                    hk_meta = bridge._public_item_meta(bridge._info_by_key["香港"], with_probe=True, conn=ro)
                    kh_meta = bridge._public_item_meta(bridge._info_by_key["高雄"], with_probe=True, conn=ro)
                    haik_meta = bridge._public_item_meta(bridge._info_by_key["海口"], with_probe=True, conn=ro)
                    mh_meta = bridge._public_item_meta(bridge._info_by_key["1900梅惠"], with_probe=True, conn=ro)
                    tp_meta = bridge._public_item_meta(bridge._info_by_key["臺北"], with_probe=True, conn=ro)

                self.assertEqual(hk_meta["synthTier"], "lookup_only")
                self.assertEqual(kh_meta["synthTier"], "lookup_only")
                self.assertEqual(haik_meta["synthTier"], "ipa_ready")
                self.assertEqual(mh_meta["synthTier"], "ipa_ready")
                self.assertTrue(mh_meta["isToneless"])
                self.assertFalse(tp_meta["isToneless"])
                self.assertEqual(tp_meta["duplicateBuiltinId"], "builtin:dia-nan-tw")
                self.assertEqual(tp_meta["duplicateKind"], "complementary")

                # Stale v1 probe-cache.json must be ignored on remount
                bridge._save_probe_cache()
                pcf = bridge._probe_cache_file()
                stale = json.loads(pcf.read_text(encoding="utf-8"))
                stale["cleanerVersion"] = 1
                stale["probes"]["香港"] = {"synthTier": "ipa_ready", "probeReason": ""}
                pcf.write_text(json.dumps(stale), encoding="utf-8")
                bridge.mount(str(db_path))
                self.assertNotIn("香港", bridge._probe_cache)
            finally:
                bridge.unmount(delete_cache=True)

    def test_reading_layer_tags_extraction_and_export_parity(self) -> None:
        self.assertEqual(CLEANER_VERSION, 4)
        self.assertEqual(extract_reading_tags_from_note("文讀"), (["wen"], ""))
        self.assertEqual(extract_reading_tags_from_note("老派文讀"), (["wen", "old"], ""))
        self.assertEqual(extract_reading_tags_from_note("新派白读"), (["bai", "new"], ""))
        self.assertEqual(extract_reading_tags_from_note("老派，指樹木"), (["old"], "指樹木"))
        for gloss in ("白菜", "白頭", "老人", "新年", "文章", "讀書", "人口", "青菜", "訓話", "新書"):
            tags, rem = extract_reading_tags_from_note(gloss)
            self.assertEqual(tags, [], f"gloss {gloss!r} should not produce layer tags")
            self.assertEqual(rem, gloss)

        tones = {"1": ("42", "陰平"), "7": ("5", "陰入")}
        parsed = normalize_mcpdict_cell("sak7-(老派), sɿk7=(新派), pa1=+(古義)", tones)
        by_ipa = {r["ipa"]: r for r in parsed}
        self.assertEqual(by_ipa["sak̚˥"]["tags"], ["bai", "old"])
        self.assertEqual(by_ipa["sɿk̚˥"]["tags"], ["wen", "new"])
        self.assertEqual(by_ipa["pa˦˨"]["tags"], ["wen", "alt"])
        self.assertEqual(by_ipa["pa˦˨"]["gloss"], "古義")

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            db_path = tmp_dir / "mcpdict_tags.db"
            cache_dir = tmp_dir / "cache"
            conn = sqlite3.connect(str(db_path))
            try:
                conn.execute(
                    'CREATE TABLE info ("語言" TEXT,"簡稱" TEXT,"地點" TEXT,"地圖集二分區" TEXT,"音典分區" TEXT,"聲調" TEXT,"字表來源" TEXT,"參考文獻" TEXT,"字數" INTEGER)'
                )
                conn.execute('CREATE TABLE mcpdict ("漢字" TEXT,"nc" TEXT)')
                conn.execute(
                    'INSERT INTO info VALUES (?,?,?,?,?,?,?,?,?)',
                    ("南昌話", "nc", "江西省 南昌市", "贛語", "大江－贛語", json.dumps({"1": ["42", "陰平"], "7": ["5", "陰入"]}), "測試", "", 5000),
                )
                conn.executemany(
                    'INSERT INTO mcpdict ("漢字","nc") VALUES (?,?)',
                    [
                        ("石", "sak7-(老派), sɿk7="),
                        ("人", "ȵin1"),
                    ],
                )
                conn.commit()
            finally:
                conn.close()

            bridge = McpDictBridge(cache_dir=cache_dir)
            try:
                bridge.mount(str(db_path))
                exported = bridge.export_dialect("nc")
                self.assertEqual(exported["cleanerVersion"], 4)
                by_word = {e["word"]: e for e in exported["entries"]}
                self.assertNotIn("readings", by_word["人"])
                self.assertEqual(
                    by_word["石"]["readings"],
                    [
                        {"ipa": "sak̚˥", "tags": ["bai", "old"]},
                        {"ipa": "sɿk̚˥", "tags": ["wen"]},
                    ],
                )
            finally:
                bridge.unmount(delete_cache=True)


if __name__ == "__main__":
    unittest.main()
