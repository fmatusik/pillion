package dev.pillion.core.rules

import dev.pillion.core.ancs.CallAction
import dev.pillion.core.ancs.CallPhase
import dev.pillion.core.ancs.PhoneCall
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AutoPilotTest {
    private class Recorder : AutoPilot.Listener {
        val performed = mutableListOf<Pair<UInt, CallAction>>()
        var countdown: Countdown? = null
        var ticking = false

        override fun scheduleTick() { ticking = true }
        override fun stopTicking() { ticking = false }
        override fun onCountdown(countdown: Countdown?) { this.countdown = countdown }
        override fun perform(uid: UInt, action: CallAction) { performed += uid to action }
    }

    private val out = Recorder()
    private val pilot = AutoPilot(out).apply { riding = true }

    private fun rule(action: RuleAction, caller: CallerMatch, delay: Int = 3, confirmed: Boolean = false) =
        Rule("rule", true, "rule", caller, true, action, delay, confirmed)

    private val answerAnia = rule(RuleAction.ANSWER, CallerMatch.Exact(listOf("Ania")))

    private fun ringing(name: String?, uid: UInt = 1u) = PhoneCall(uid, CallPhase.RINGING, name, true, true, false)

    private fun ring(call: PhoneCall) = pilot.onCallsChanged(listOf(call))

    private fun tick(times: Int) = repeat(times) { pilot.onTick() }

    @Test
    fun `answers after the delay`() {
        pilot.rules = listOf(answerAnia)
        ring(ringing(null))
        assertNull(out.countdown)
        ring(ringing("Ania"))
        assertEquals(Countdown(1u, CallAction.ANSWER, 3, "rule"), out.countdown)
        tick(2)
        assertEquals(1, out.countdown?.secondsLeft)
        assertTrue(out.performed.isEmpty())
        tick(1)
        assertEquals(listOf(1u to CallAction.ANSWER), out.performed)
        assertNull(out.countdown)
        assertTrue(!out.ticking)
    }

    @Test
    fun `no delay acts at once`() {
        pilot.rules = listOf(rule(RuleAction.ANSWER, CallerMatch.Any, delay = 0))
        ring(ringing("Ania"))
        assertEquals(1, out.performed.size)
    }

    @Test
    fun `cancelling is final for this call only`() {
        pilot.rules = listOf(answerAnia)
        ring(ringing("Ania"))
        pilot.cancel()
        ring(ringing("Ania").copy(canDecline = false))
        tick(10)
        assertTrue(out.performed.isEmpty() && out.countdown == null)

        pilot.onCallsChanged(emptyList())
        ring(ringing("Ania", uid = 2u))
        assertEquals(2u, out.countdown?.uid)
    }

    @Test
    fun `stops when the caller gives up or the rider acts first`() {
        pilot.rules = listOf(answerAnia)
        ring(ringing("Ania"))
        pilot.onCallsChanged(emptyList())
        tick(5)
        ring(ringing("Ania", uid = 2u))
        ring(ringing("Ania", uid = 2u).copy(pendingAction = CallAction.DECLINE))
        tick(5)
        assertTrue(out.performed.isEmpty())
    }

    @Test
    fun `only shows without a matching rule or when not riding`() {
        pilot.rules = listOf(answerAnia)
        ring(ringing("Bartek"))
        assertNull(out.countdown)
        pilot.riding = false
        ring(ringing("Ania", uid = 2u))
        assertNull(out.countdown)
    }

    @Test
    fun `getting off the motorcycle stops the countdown`() {
        pilot.rules = listOf(answerAnia)
        ring(ringing("Ania"))
        pilot.riding = false
        tick(5)
        assertTrue(out.performed.isEmpty())
    }

    @Test
    fun `declines only when confirmed`() {
        pilot.rules = listOf(rule(RuleAction.DECLINE, CallerMatch.Unknown, delay = 0))
        ring(ringing(""))
        assertTrue(out.performed.isEmpty())
        pilot.rules = listOf(rule(RuleAction.DECLINE, CallerMatch.Unknown, delay = 0, confirmed = true))
        ring(ringing("", uid = 2u))
        assertEquals(listOf(2u to CallAction.DECLINE), out.performed)
    }

    @Test
    fun `a failed name lookup is not an unknown caller`() {
        pilot.rules = listOf(rule(RuleAction.DECLINE, CallerMatch.Unknown, delay = 0, confirmed = true))
        ring(ringing(null).copy(nameLookupFailed = true))
        assertTrue(out.performed.isEmpty())
    }

    @Test
    fun `leaves two calls to the rider, even after one of them ends`() {
        pilot.rules = listOf(rule(RuleAction.ANSWER, CallerMatch.Any))
        ring(ringing("Ania"))
        val active = PhoneCall(5u, CallPhase.ACTIVE, "Ania", false, false, true)
        pilot.onCallsChanged(listOf(active, ringing("Bartek", uid = 6u)))
        assertNull(out.countdown)
        ring(ringing("Bartek", uid = 6u))
        tick(5)
        assertTrue(out.performed.isEmpty())
    }

    @Test
    fun `only shows a call that was ringing before the phones connected`() {
        pilot.rules = listOf(answerAnia)
        ring(ringing("Ania").copy(preExisting = true))
        assertNull(out.countdown)
    }

    @Test
    fun `respects what the iPhone offers`() {
        pilot.rules = listOf(answerAnia)
        ring(ringing("Ania").copy(canAnswer = false))
        assertNull(out.countdown)
    }
}
