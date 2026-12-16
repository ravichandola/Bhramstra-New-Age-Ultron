# Vaayu: aur kahan kaam aayega, aur app me kya sudhar karein

17 December 2026. Yeh report repo ke docs aur code se bani hai. Voice wala koi bhi hissa abhi bana nahi hai.

## 1. Kya Vaayu se baat ho sakti hai?

Haan. Two-way baat ban sakti hai.

```
Aap:    "Yeh bug Jira me daal do."
Vaayu:  "Title: Duplicate folder ban raha hai. Screenshot laga diya. Bhej doon?"
Aap:    "Title me login wala likho."
Vaayu:  "Badal diya. Ab bhej doon?"
Aap:    (Send pe click)
Vaayu:  "BHR-123 ban gaya."
```

**Vaayu kab bolega**, baaki time chup:

- Bahar kuch bhejne se pehle (Jira), padh kar poochega.
- Jab samajh na aaye: "Do Delete button hain, kaunsa?"
- Jab atak jaaye: "OTP maang raha hai, aap daal do."
- Lamba kaam khatam ho: "12 pass, 1 fail."

**Kaise banega**

- **Sunna:** shortcut dabakar bolna.
- **Bolna:** browser ka apna text-to-speech (`speechSynthesis`), muft, aur Hindi awaaz mil sakti hai. Insaan jaisi real-time awaaz baad me, Agent-vayu ke live voice adapters se.
- Vaayu bolte waqt mic band, taaki apni hi awaaz na sune.
- Har baat screen pe likhi bhi dikhe, aur mute button ho.
- Send ya approve shuru me click se hi. Bharosa banne ke baad "haan bhej do" joda ja sakta hai.

## 2. Aur kahan use kar sakte ho

| Aap bolo | Kya hoga | Neeche kya pehle se hai |
| --- | --- | --- |
| "Jira me daal do" | Preview sunayega, phir issue banayega | Jira button aur connector |
| "Pass", "Fail, note: button nahi chala" | Manual run bina haath lagaye | Manual suite runs |
| "Folders suite chalao" | Suite chalegi | Companion aur suites |
| "Kal raat kya fail hua?" | Jawab bol ke dega | Run data aur MCP read tools |
| "Is page ko scan karo" | Quick ya Deep scan | Scan |
| "Yeh test case padh ke sunao" | Review ke waqt steps sunayega | Review |
| "Playwright export karo" | File ban jaayegi | Export |
| "Yahan check lagao ki total sahi ho" | Checkpoint lagega | Checkpoints |

Sabse zyada fayda **manual run** aur **bug report** me hoga: haath app pe rehte hain.

**Jira ka status poochna** ("BHR-123 ka kya hua?") naya kaam hai. Abhi Jira se wapas status nahi aata.

**Bhramastra ke bahar:** Agent-vayu ko apne Mac pe seedha chala kar dictation aur apps kholna kar sakte ho. Do savdhani: woh screen AI provider ko bhejta hai, aur kabhi kaam hue bina "ho gaya" bol deta hai. Testing ke natije ke liye us pe bharosa mat karna.

## 3. App me sudhar

### Pehle karo

| # | Sudhar | Kyon |
| --- | --- | --- |
| 1 | Jira ko asli Atlassian site pe test karo | Docs ke hisaab se abhi tak try nahi hua. "Jira me daal do" isi pe tikta hai. |
| 2 | MCP endpoint deploy karke test karo | Yeh bhi abhi try nahi hua |
| 3 | Recording me API calls capture karo | Specs ko pata nahi chalta kis call ka wait karna hai, isliye flaky ho sakte hain. Vaayu ke rules ko bhi yahi chahiye. |
| 4 | "Delete my account" ka button | Database me function hai, koi screen use bulati nahi. Privacy ke liye zaroori. |
| 5 | Keyboard shortcuts | Abhi ek bhi nahi. Push-to-talk ko chahiye. |

### Uske baad

| # | Sudhar | Kyon |
| --- | --- | --- |
| 6 | Jira: attachment retry button aur "reconnect karo" banner | Fail hone pe user atak jaata hai |
| 7 | AI Tester ko screen dikhana | Kata text aur tooti image abhi pakad nahi aati |
| 8 | Console se run: environment chunna, single test chalana, kai suites saath | Abhi "Not built" list me hain |
| 9 | Google, Microsoft, GitHub login ko automated run me verify karo | Abhi verify nahi hua |
| 10 | Purana collector code hatao (`src/background/worker.ts`, `src/content/recorder.ts`) | Do raaste dekh kar developer confuse hota hai |
| 11 | Badi files todo: `content.ts` (1074 lines), `exportService.ts` (1427), `crawler.ts` (1726) | Badalna mushkil aur risky |

### Jo tool akela theek nahi kar sakta

Captcha, SMS ya email OTP, feature flags, reset hua staging data, aur month-end jaise time rules. Inke liye test environment ki setting chahiye.

## 4. Meri salah: kis order me

1. Jira aur MCP asli pe test karo.
2. API capture aur keyboard shortcuts.
3. "Bolo aur ho jaaye", saath me chhote bole gaye jawab.
4. Voice se manual run aur Jira.
5. Screen wali checking, phir rules aur negative tests.
