"""Submission scope matching, kept in sync with backend/app/domain/conflicts.py."""

from functools import cache, lru_cache


def normalize_scope(scope: str) -> str:
    s = scope.strip().replace("\\", "/")
    while s.startswith("./"):
        s = s[2:]
    s = s.strip("/")
    return s


def _split_segments(scope: str) -> tuple[str, ...]:
    norm = normalize_scope(scope)
    if not norm:
        return ()
    return tuple(seg for seg in norm.split("/") if seg)


@lru_cache(maxsize=4096)
def _glob_segment_matches(text: str, pattern: str) -> bool:
    """Return True iff concrete single-segment `text` matches glob `pattern`."""

    @cache
    def dp(i: int, j: int) -> bool:
        if i == len(text) and j == len(pattern):
            return True
        if j < len(pattern) and pattern[j] == "*":
            return dp(i, j + 1) or (i < len(text) and dp(i + 1, j))
        if i == len(text) or j == len(pattern):
            return False
        if pattern[j] == "?" or text[i] == pattern[j]:
            return dp(i + 1, j + 1)
        return False

    return dp(0, 0)


@lru_cache(maxsize=4096)
def _glob_segment_subset(child_pat: str, parent_pat: str) -> bool:
    """Conservative-exact check: True iff L(child_pat) <= L(parent_pat) for single-segment globs."""
    if parent_pat == "*" or child_pat == parent_pat:
        return True
    if "*" not in child_pat and "?" not in child_pat:
        return _glob_segment_matches(child_pat, parent_pat)
    if "*" not in parent_pat and "?" not in parent_pat:
        return False
    # Check prefix/suffix containment for common patterns like auth_*.py <= *.py or api_* <= *
    if parent_pat.startswith("*") and parent_pat.count("*") == 1 and "?" not in parent_pat:
        return child_pat.endswith(parent_pat[1:])
    if parent_pat.endswith("*") and parent_pat.count("*") == 1 and "?" not in parent_pat:
        return child_pat.startswith(parent_pat[:-1])
    if parent_pat.count("*") == 1 and "?" not in parent_pat:
        pre, suf = parent_pat.split("*", 1)
        return child_pat.startswith(pre) and child_pat.endswith(suf) and len(child_pat) >= len(pre) + len(suf)
    return False


def scope_is_subset(child_scope: str, parent_scope: str) -> bool:
    """Return True iff every path/resource matched by child_scope is also matched by parent_scope."""
    segs_c = _split_segments(child_scope)
    segs_p = _split_segments(parent_scope)
    if not segs_c or not segs_p:
        return False

    @cache
    def dp(i: int, j: int) -> bool:
        if i == len(segs_c) and j == len(segs_p):
            return True
        if j < len(segs_p) and segs_p[j] == "**":
            # '**' in parent can match 0 or more segments in child (including child's '**')
            if dp(i, j + 1):
                return True
            if i < len(segs_c):
                return dp(i + 1, j)
            return False
        if i < len(segs_c) and segs_c[i] == "**":
            # Child has '**' while parent does not at this position -> child can match unbounded depth
            return False
        if i == len(segs_c) or j == len(segs_p):
            return False
        if _glob_segment_subset(segs_c[i], segs_p[j]):
            return dp(i + 1, j + 1)
        return False

    return dp(0, 0)


def find_out_of_bounds_scopes(changed_scopes: list[str], allowed_scopes: list[str]) -> list[str]:
    """Return any changed scope not covered by at least one allowed exclusive scope."""
    norm_allowed = [normalize_scope(s) for s in allowed_scopes if normalize_scope(s)]
    out_of_bounds: list[str] = []
    for changed in changed_scopes:
        nc = normalize_scope(changed)
        if not nc:
            continue
        if not norm_allowed:
            out_of_bounds.append(nc)
            continue
        if not any(scope_is_subset(nc, allowed) for allowed in norm_allowed):
            if nc not in out_of_bounds:
                out_of_bounds.append(nc)
    return out_of_bounds
