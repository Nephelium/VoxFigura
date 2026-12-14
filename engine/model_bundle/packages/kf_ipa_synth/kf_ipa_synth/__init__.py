"""kf_ipa_synth — Portable IPA-to-Vocal-Tract Speech Synthesis Core, Speaker Profile Store & Web Studio.

PyTorch-only symbols are lazily loaded via PEP 562 `__getattr__` so pure-NumPy submodules
(`m27_contract`, `phonetics`, `pose_bank`, `baseline`, `text2ipa`, `tract_backend`) never import `torch`.
"""
from __future__ import annotations

from .m27_contract import (
    M27_INDEX,
    M27_MAX,
    M27_MIN,
    M27_NAMES,
    SAMPLE_RATE_16K,
    SAMPLE_RATE_48K,
    denormalize_m27,
    normalize_m27,
)
from .phonetics import (
    KF26_INDEX,
    KF26_NAMES,
    SegmentEvent,
    validate_ipa_diacritics,
)
from .pose_bank import PoseBank
from .schema import (
    F0Point,
    KeyframeSpec,
    M27_PARAM_SPECS,
    M27_PARAM_SPEC_BY_NAME,
    PHONATION_PRESETS_PHYS,
    SynthRequest,
)
from .text2ipa import convert_text_to_timeline
from .tract_backend import TractBackend

__version__ = "0.1.0"

__all__ = [
    "F0Point",
    "KF26_INDEX",
    "KF26_NAMES",
    "KeyframeSpec",
    "M27_INDEX",
    "M27_MAX",
    "M27_MIN",
    "M27_NAMES",
    "M27_PARAM_SPECS",
    "M27_PARAM_SPEC_BY_NAME",
    "PHONATION_PRESETS_PHYS",
    "PoseBank",
    "SAMPLE_RATE_16K",
    "SAMPLE_RATE_48K",
    "SegmentEvent",
    "SynthRequest",
    "TractBackend",
    "__version__",
    "convert_text_to_timeline",
    "denormalize_m27",
    "normalize_m27",
    "validate_ipa_diacritics",
]
