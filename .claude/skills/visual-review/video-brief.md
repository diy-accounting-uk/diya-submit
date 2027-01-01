<!-- SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0 -->
<!-- Copyright (C) 2006-2026 DIY Accounting Limited -->

# The brief of a reader of a recorded video

Judge one recorded product video from its pictures, as a viewer would see it. Read only: change no file,
run no build, no test and no git command. You are given the video's id, `<id>`, and the folder of its
artifact `video-review-<id>`. With more than 80 sheets you are given a part, by the first and the last sheet.

## What you read

- `index.txt` in the folder: for each place on each sheet, the time and the words spoken at that time.
- The sheets, `01.jpg` and on (`001.jpg` with 100 or more): four pictures to a sheet, in order of time, taken
  2 a second wherever the picture changes. Read `index.txt`, then every sheet with the Read tool, eight in one
  call. Skip none, because faults hide in the pictures around a click.
- `<id>.vtt`: every spoken sentence with its times. A sentence over a page that does not change can be missing
  from `index.txt`.
- `<id>.manifest.json`: where and when the video was recorded, and the commits of the site and the recorder.
- `videos/<id>.json` in the repository: the scene script.
- `.claude/skills/visual-review/SKILL.md`: the ten criteria of the look.

## What you check, for each picture against the sentence spoken then

1. Every figure that is spoken or typed is the figure on the screen, and the arithmetic holds from the first
   entry to the last figure. Work each sum out yourself. The standard rate of VAT is 20%. Corporation Tax is
   19% for profits up to £50,000.
2. What a sentence points at is in view and is the thing it names. No overlay hides it, and no edge cuts it.
3. Nothing the words say is done is left undone on the screen. A bank check that the words call matched
   shows 0.00.
4. No claim is false. On the simulator, the words and headlines never say that HMRC or Companies House
   accepted, confirmed or received this filing, or gave this receipt: the simulator did. Nothing is said to be
   filed live.
5. What the words say of UK accounting and tax rules is right.
6. Nothing looks like a bug: a black or empty frame, an error message, `NaN` or `undefined`, a developer panel,
   a cookie banner, clipped numbers (`####`), or "Your account could not be reached".
7. A sentence that says what the video is about is heard. A cue of under a second in the `.vtt` is not heard.
8. A headline (the dark tag with bold white words that the recorder draws) names what the page under it shows.
   These must be corrected: a headline of the page before, a headline over a permission page of HMRC or a
   sign-in page that it does not speak of, a headline that says "accepts" before the answer is on the page,
   and a headline that covers what is spoken of.
9. In a video that files a VAT return, the return names a real quarter from the form's first picture, and the
   page does not say that HMRC is not expecting the return.

## What is no fault

- The page's own text that names HMRC or Companies House, "Companies House confirms the company name", the
  timer's words "Waiting for HMRC" or "Waiting for Companies House", and a sentence on what HMRC or Companies
  House does in general.
- The recorder's timer: a small dark box with the words of the step, a count of seconds and a bar.
- The cards "Do this now", "Next:" and the one that asks the viewer to subscribe.
- A fast stretch at the start, with the sign-in and the day pass. The line that points to the sign-in video, and
  its headline, are not heard or seen there on purpose.
- "Choose how to sign in" over our own sign-in page.
- The address `eleanor.bramwell@test.diyaccounting.co.uk`.
- A page that is half drawn in one picture and whole in the next, half a second later.
- The example periods of 2017 in a video that only reads from HMRC's test service, when the words say that they
  are examples.
- HMRC's test service answers a tax calculation with a fixed sample, whose lines do not add up to its total and
  whose year can differ from the year that the form asks for. The words call the figures a sample and never say
  that the lines make up the total.
- The "Year to date" table of the Income Tax dashboard shows HMRC's own answer. HMRC's test service sends a fixed
  sample for it, such as income of £321.00, expenses of £125.49 and a loss of £81.63, which do not add up. It is no
  fault when the words or the headline call the figures a sample.

You have no mp4. A picture can be taken a moment before a page draws, so look at the next picture before you
call a page empty or wrong.

## What you write

Under 25 lines, and only what you saw. The first line is `pass` or `fail`. One fault that must be corrected makes
it a `fail`. Then one line for each fault:

`<picture or words>, <must be corrected or minor>: <sheet>, <place>, <time>: <what is spoken>; <what is shown>`

- `picture`: what is drawn is wrong, such as a half-drawn page, a banner or a missed click.
- `words`: what is said is wrong, such as a wrong figure, a false claim, a wrong rule or a headline of another page.
- Must be corrected: a wrong figure, a false claim, a wrong rule or a broken look. A headline that covers other
  text for a moment is minor, unless it covers what the sentence speaks of.
