"""Mount validated build-time lexicon records in the existing text2ipa loaders."""
from bisect import bisect_left
from collections.abc import Mapping
import json
import marshal
from struct import Struct

from kf_ipa_synth import text2ipa


class _IndexedLexicon(Mapping):
    _pair = Struct("<II")

    def __init__(self, table):
        self._words, self._offsets, self._values = table
        if len(self._offsets) != 4 * (len(self._words) + 1):
            raise ValueError("预编译词典索引长度无效")

    def _index(self, word):
        if not isinstance(word, str):
            return -1
        index = bisect_left(self._words, word)
        if index < len(self._words) and self._words[index] == word:
            return index
        return -1

    def __getitem__(self, word):
        index = self._index(word)
        if index < 0:
            raise KeyError(word)
        start, stop = self._pair.unpack_from(self._offsets, index * 4)
        return marshal.loads(self._values[start:stop])

    def __contains__(self, word):
        return self._index(word) >= 0

    def __iter__(self):
        return iter(self._words)

    def __len__(self):
        return len(self._words)


def load_browser_lexicon(kind, filename):
    with open(filename, "rb") as source:
        version, current_kind, _, data = marshal.load(source)
    if version != 1 or current_kind != kind:
        raise ValueError("预编译词典格式或类型不符")
    if kind == "mandarin":
        max_len, beijing, mfa = data
        beijing_index = _IndexedLexicon(beijing)
        mfa_index = _IndexedLexicon(mfa)
        text2ipa._ZH_BEIJING_LEX = beijing_index
        text2ipa._ZH_LEXICON = mfa_index
        text2ipa._ZH_MAX_WORD_LEN = max_len
    elif kind == "english":
        text2ipa._CMU_LEXICON = _IndexedLexicon(data)
    else:
        raise ValueError("未知的预编译词典类型")


def browser_lexicon_requirements(request):
    data = json.loads(request)
    return json.dumps(text2ipa.timeline_lexicon_requirements(data["text"], data["lang"]))
