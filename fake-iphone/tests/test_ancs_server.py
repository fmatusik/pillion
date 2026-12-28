"""The simulator itself has to follow the ANCS specification, or the other tests prove nothing."""

import struct

import pytest

from fake_iphone import (
    ACTION_FAILED,
    INVALID_COMMAND,
    INVALID_PARAMETER,
    UNKNOWN_COMMAND,
    AncsServer,
)


@pytest.fixture
def ancs():
    server = AncsServer()
    server.source, server.data = [], []
    server.on_source = server.source.append
    server.on_data = server.data.append
    return server


def get_title(uid: int, limit: int = 128) -> bytes:
    return struct.pack("<BIBH", 0, uid, 1, limit)


def perform(uid: int, action: int) -> bytes:
    return struct.pack("<BIB", 2, uid, action)


def test_ring_and_title(ancs):
    uid = ancs.ring("Żółta")
    assert ancs.source == [bytes([0, 0x18, 1, 1]) + uid.to_bytes(4, "little")]
    assert ancs.handle_command(get_title(uid)) == 0
    title = "Żółta".encode()
    assert ancs.data == [bytes([0]) + uid.to_bytes(4, "little") + bytes([1, len(title), 0]) + title]


def test_title_is_limited_and_fragmented(ancs):
    uid = ancs.ring("abcdef")
    ancs.fragment_size = 5
    ancs.handle_command(get_title(uid, 3))
    assert [len(f) for f in ancs.data] == [5, 5, 1]
    assert b"".join(ancs.data).endswith(b"\x03\x00abc")


def test_answer_turns_into_an_active_call_that_can_be_hung_up(ancs):
    uid = ancs.ring("Ania")
    assert ancs.handle_command(perform(uid, 0)) == 0
    (active,) = ancs.notifications.values()
    assert (active.category, active.uid != uid) == (12, True)
    assert ancs.handle_command(perform(active.uid, 0)) == ACTION_FAILED
    assert ancs.handle_command(perform(active.uid, 1)) == 0
    assert ancs.actions == [("answer", "Ania"), ("hang_up", "Ania")]
    assert not ancs.notifications


def test_errors(ancs):
    uid = ancs.ring("Ania")
    assert ancs.handle_command(b"\x09") == UNKNOWN_COMMAND
    assert ancs.handle_command(b"\x02\x01") == INVALID_COMMAND
    assert ancs.handle_command(perform(99, 0)) == INVALID_PARAMETER
    ancs.next_action_error = ACTION_FAILED
    assert ancs.handle_command(perform(uid, 0)) == ACTION_FAILED
    assert ancs.handle_command(perform(uid, 0)) == 0


def test_new_session_replaces_uids_and_marks_calls_as_older(ancs):
    old = ancs.ring("Ania")
    ancs.new_session()
    assert old not in ancs.notifications
    assert ancs.source[-1][1] == 0x18 | 0x04
    assert ancs.handle_command(perform(old, 0)) == INVALID_PARAMETER
