"""
grants.py - write a grant proposal to the layout of a funding scheme.

A document can be tied to a funding scheme (MSCA Postdoctoral Fellowships, ERC Starting Grant, Horizon Europe,
NSF, NIH…). From the scheme this module:
  * lists the parts and sections the official template asks for, in its order, with what each one should say,
  * checks which sections are there, how many pages each one takes in the scheme's format (an estimate),
    and the page limit of each part,
  * gives suggestions that follow the evaluation criteria (things evaluators look for and that are often forgotten),
  * adds the missing sections as empty headings with a note on what to write,
  * turns an existing draft (Word, PDF, text) into a document with the scheme's headings.

The schemes are the requirements as stated in the official templates and guides checked in December 2026
(see CHECKED); calls change every year, so the person is always pointed to the current call documents.
Nothing here is sent anywhere.
"""
from __future__ import annotations

import math
import re

CHECKED = "December 2026"


def _S(sid, title, lvl=3, syn=None, req="required", part="", num="", pages=None, note="", tips=None, checks=None, words=None, chars=None):
    return {"id": sid, "title": title, "lvl": lvl, "syn": [s.lower() for s in (syn or [title.lower()])], "req": req, "part": part, "num": num,
            "pages": pages, "note": note, "tips": tips or [], "checks": checks or [], "words": words, "chars": chars}


def _any(phrases, msg):
    return {"any": phrases, "msg": msg}


def _table(msg):
    return {"table": True, "msg": msg}


def _all(phrases, msg):
    return {"all": phrases, "msg": msg}


_NOURL = {"nourl": True, "msg": "Remove the web addresses: they are not allowed here (or evaluators ignore them)."}

# ---------------------------------------------------------------- page formats (what the templates ask for)
F_EU = {"paper": "A4", "font": "Times New Roman", "family": "serif", "pt": 11, "margins": [15, 15, 15, 15],
        "text": "A4, Times New Roman (or Arial, Calibri) at least 11 pt, margins at least 15 mm, single line spacing"}
F_MSCA = {**F_EU, "text": "A4, Times New Roman (or Times, Nimbus Roman) at least 11 pt also in tables, margins at least 15 mm (headers and footers excluded), single line spacing; captions and footnotes at least 8 pt"}
F_ERC = {"paper": "A4", "font": "Times New Roman", "family": "serif", "pt": 11, "margins": [20, 20, 15, 20],
         "text": "A4, Times New Roman or Arial (or similar) at least 11 pt, margins 2 cm at the sides and 1.5 cm at the bottom, single line spacing"}
F_NSF = {"paper": "letter", "font": "Times New Roman", "family": "serif", "pt": 11, "margins": [25.4, 25.4, 25.4, 25.4],
         "text": "US Letter, 1 inch margins; Arial, Courier New or Palatino Linotype at least 10 pt, Times New Roman or Computer Modern at least 11 pt; no more than 6 lines per inch"}
F_NIH = {"paper": "letter", "font": "Arial", "family": "sans", "pt": 11, "margins": [12.7, 12.7, 12.7, 12.7],
         "text": "US Letter, margins at least 0.5 inch; Arial, Georgia, Helvetica or Palatino Linotype at least 11 pt; no more than 6 lines per inch"}
F_GEN = {"paper": "A4", "font": "Times New Roman", "family": "serif", "pt": 11, "margins": [20, 20, 20, 20], "text": "A4, 11 pt, 2 cm margins (check the call)"}

# ---------------------------------------------------------------- the common pieces
_OPEN_SCI = _any(["open science", "open access", "fair", "data management", "repository", "zenodo", "preprint"],
                 "Say how you practise open science: open access to publications, FAIR data, a data management plan, sharing code or protocols.")
_GENDER = _any(["gender", "sex ", "sex and", "diversity"],
               "Say whether the gender dimension (sex and gender analysis) is relevant to the research, and if not, why not: evaluators look for it.")
_DEC = _all(["dissemination", "exploitation", "communication"],
            "Cover the three things separately: dissemination (to scientists), exploitation (use of the results) and communication (to the public).")
_RISK = _any(["risk", "mitigation", "contingency", "fallback", "plan b", "alternative"],
             "Name the main risks and, for each, how likely it is and what you would do instead (mitigation).")
_GANTT = _table("Add the work plan as a table (Gantt chart, work packages, deliverables, milestones): evaluators expect to see it at a glance.")


def _msca_pf():
    P = "b1"
    secs = [
        _S("exc", "1. Excellence", 2, ["excellence"], part=P, num="1"),
        _S("obj", "1.1 Quality and pertinence of the project's research and innovation objectives", 3,
           ["quality and pertinence", "research and innovation objectives", "objectives"], part=P, num="1.1", pages=1.5,
           note="The objectives (measurable and verifiable), how ambitious they are, the state of the art and how the project goes beyond it.",
           tips=["Number the objectives (O1, O2…) and refer back to them in the work plan.", "Summarise the state of the art briefly and say exactly what is new."],
           checks=[_any(["state of the art", "state-of-the-art", "beyond", "novel", "for the first time"], "Say clearly how the project goes beyond the state of the art."),
                   _any(["objective", "aim", "o1"], "State the objectives explicitly (O1, O2…), so that evaluators find them at once.")]),
        _S("meth", "1.2 Soundness of the proposed methodology", 3, ["soundness of the proposed methodology", "methodology", "methods"], part=P, num="1.2", pages=2,
           note="The methods and why they fit, interdisciplinary aspects, the gender dimension and other diversity aspects (if relevant), open science practices, research data management, and how AI is used in the research (if at all).",
           tips=["Justify each method against the alternatives.", "The question on how AI is used in the research is new: answer it, even if only to say AI is not used."],
           checks=[_GENDER, _OPEN_SCI, _any(["interdisciplinar", "multidisciplinar", "cross-disciplin"], "Mention interdisciplinary aspects, if any (or say why the project is mono-disciplinary)."),
                   _any([" ai ", "artificial intelligence", "machine learning", "generative"], "Say whether and how AI is used in the research (the 2026 template asks).")]),
        _S("sup", "1.3 Quality of the supervision, training and of the two-way transfer of knowledge between the researcher and the host", 3,
           ["quality of the supervision", "supervision", "training and of the two-way", "two-way transfer"], part=P, num="1.3", pages=1,
           note="The supervisor's experience in supervising (numbers), the training you will receive (scientific and transferable skills) and what you bring to the host in return.",
           tips=["Write this with the supervisor: give numbers (PhD students and postdocs supervised, grants, collaborations).",
                 "Knowledge transfer goes both ways: say what the host learns from you, not only what you learn."],
           checks=[_any(["two-way", "two way", "bring to the host", "transfer of knowledge", "knowledge transfer"], "Describe the two-way transfer of knowledge: what you bring to the host, not only what you receive."),
                   _any(["supervis"], "Describe the supervisor's track record in supervising researchers.")]),
        _S("res", "1.4 Quality and appropriateness of the researcher's professional experience, competences and skills", 3,
           ["quality and appropriateness of the researcher", "researcher's professional experience", "professional experience", "competences and skills"], part=P, num="1.4", pages=0.75,
           note="Your experience and skills, with examples from your CV, and how they fit the project. Say how the project builds on them and fills your gaps.",
           checks=[_any(["my ", " i ", "experience", "expertise"], "Link your own experience (examples from your CV) to the project.")]),
        _S("imp", "2. Impact", 2, ["impact"], part=P, num="2"),
        _S("career", "2.1 Credibility of the measures to enhance the career perspectives and employability of the researcher and contribution to his/her skills development", 3,
           ["credibility of the measures", "career perspectives", "career development", "employability"], part=P, num="2.1", pages=0.75,
           note="How the fellowship moves your career on: new skills, networks, independence, and where you want to be after it (a Career Development Plan).",
           checks=[_any(["career development plan", "career plan", "cdp"], "Mention the Career Development Plan you will draw up with the supervisor."),
                   _any(["independen", "after the fellowship", "long-term", "position"], "Say where the fellowship takes you (independence, the position you aim at).")]),
        _S("dec", "2.2 Suitability and quality of the measures to maximise expected outcomes and impacts, as set out in the dissemination and exploitation plan, including communication activities", 3,
           ["suitability and quality of the measures", "measures to maximise", "dissemination and exploitation", "dissemination"], part=P, num="2.2", pages=1,
           note="Dissemination (journals, conferences, open access), exploitation (who will use the results, IP if any), communication to the public (concrete activities, audiences).",
           tips=["Be concrete: name target journals, conferences, events, audiences and numbers.", "Communication is for the general public, dissemination is for those who can use the results."],
           checks=[_DEC]),
        _S("mag", "2.3 The magnitude and importance of the project's contribution to the expected scientific, societal and economic impacts", 3,
           ["magnitude and importance", "expected scientific, societal", "contribution to the expected"], part=P, num="2.3", pages=0.75,
           note="The scientific, societal and economic impacts, with who benefits and how much (scale and significance).",
           checks=[_all(["scientific", "societal", "economic"], "Cover the scientific, the societal and the economic impact (say so if one is limited).")]),
        _S("impl", "3. Quality and Efficiency of the Implementation", 2, ["quality and efficiency of the implementation", "implementation"], part=P, num="3"),
        _S("plan", "3.1 Quality and effectiveness of the work plan, assessment of risks and appropriateness of the effort assigned to work packages", 3,
           ["quality and effectiveness of the work plan", "work plan", "workplan"], part=P, num="3.1", pages=1.5,
           note="Work packages, deliverables and milestones linked to the objectives of 1.1; a Gantt chart that also shows training, secondments and dissemination; the risks per work package with their mitigation.",
           checks=[_GANTT, _RISK, _any(["deliverable", "milestone"], "List deliverables and milestones (with the month they fall in).")]),
        _S("host", "3.2 Quality and capacity of the host institutions and participating organisations, including hosting arrangements", 3,
           ["quality and capacity of the host", "host institution", "hosting arrangements", "capacity of the host"], part=P, num="3.2", pages=0.75,
           note="The infrastructure, facilities and support the host gives to this project (relate them to the project, do not just list them), and the hosting arrangements.",
           checks=[_any(["infrastructure", "facilit", "equipment", "laborator", "support"], "Relate the host's infrastructure and support to what the project needs.")]),
        _S("cv", "4. CV of the researcher", 2, ["cv of the researcher", "curriculum vitae", "cv"], part="b2", num="4",
           note="Part B-2, no page limit: education, positions, publications, grants, and any career breaks or unconventional paths."),
        _S("orgs", "5. Capacity of the participating organisations", 2, ["capacity of the participating organisations", "participating organisations"], part="b2", num="5",
           note="Tables 5.1 and 5.2: one page for the beneficiary, half a page per associated partner."),
        _S("ethics", "6. Ethics and security", 2, ["ethics and security", "ethics", "security"], req="recommended", part="b2", num="6",
           note="Only if there was no room in Part A: ethics issues and the security screening."),
        _S("green", "Environmental considerations (MSCA Green Charter)", 2, ["environmental considerations", "green charter"], req="recommended", part="b2",
           note="How the project follows the MSCA Green Charter (travel, energy, materials)."),
        _S("aiuse", "Use of generative AI in preparing this proposal", 2, ["use of generative ai", "use of ai", "generative ai"], req="optional", part="b2",
           note="Only if you used generative AI to write the proposal: the tool, what for, and in which sections."),
    ]
    return {
        "id": "msca-pf", "name": "MSCA Postdoctoral Fellowships", "short": "MSCA PF", "funder": "European Commission (REA), Horizon Europe", "region": "eu",
        "format": F_MSCA, "sections": secs,
        "parts": [{"id": "b1", "name": "Part B-1", "pages": 10, "refs_in": True, "note": "From page 11 on, the evaluators do not see the text."},
                  {"id": "b2", "name": "Part B-2", "pages": None, "note": "No page limit (Table 5.2: one page for the beneficiary, half a page per associated partner)."}],
        "criteria": [{"name": "Excellence", "weight": 50, "desc": "Objectives and state of the art, methodology, supervision and two-way transfer of knowledge, your experience."},
                     {"name": "Impact", "weight": 30, "desc": "Your career and skills, dissemination, exploitation and communication, size of the impact."},
                     {"name": "Quality and efficiency of the implementation", "weight": 20, "desc": "Work plan, risks, effort, host and hosting arrangements."}],
        "scoring": "Each criterion is scored 0–5; the overall threshold is 70%. A proposal with the same researcher and host that scored below 80% the year before cannot be resubmitted.",
        "duration": "European Fellowships 12–24 months; Global Fellowships 24–36 months (12–24 outside Europe plus a 12-month return phase); an optional non-academic placement of up to 6 months at the end.",
        "deadline": "The 2026 call opened on 9 April and closed on 9 September 2026. The 2027 call is expected on a similar calendar: check the Funding & Tenders Portal.",
        "rules": ["Part B-1 is written around the three award criteria and must follow the numbered headings of the template.",
                  "References cited in Part B-1 count in the 10 pages: many applicants use short numbered references or footnotes.",
                  "Hyperlinks in Part B-1 are disregarded by the evaluators.",
                  "Write for evaluators who may not be specialists of your sub-field: define the jargon and make the objectives easy to find."],
        "links": [("MSCA Postdoctoral Fellowships (call page)", "https://marie-sklodowska-curie-actions.ec.europa.eu/actions/postdoctoral-fellowships"),
                  ("Funding & Tenders Portal: calls and templates", "https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/opportunities/calls-for-proposals"),
                  ("REA: MSCA Postdoctoral Fellowships", "https://rea.ec.europa.eu/funding-and-grants/horizon-europe-marie-sklodowska-curie-actions/msca-postdoctoral-fellowships_en")],
    }


def _msca_dn():
    P = "b1"
    secs = [
        _S("exc", "1. Excellence", 2, ["excellence"], part=P, num="1"),
        _S("obj", "1.1 Quality and pertinence of the project's research and innovation objectives", 3, ["quality and pertinence", "research and innovation objectives", "objectives"], part=P, num="1.1", pages=3,
           note="The research objectives of the network, their ambition and the state of the art.", checks=[_any(["state of the art", "state-of-the-art", "beyond"], "Say how the network goes beyond the state of the art.")]),
        _S("meth", "1.2 Soundness of the proposed methodology", 3, ["soundness of the proposed methodology", "methodology"], part=P, num="1.2", pages=4,
           note="The methodology, interdisciplinary aspects, the gender dimension, open science practices and data management.", checks=[_GENDER, _OPEN_SCI]),
        _S("train", "1.3 Quality and credibility of the training programme", 3, ["quality and credibility of the training", "training programme"], part=P, num="1.3", pages=3,
           note="The training programme: research and transferable skills, network-wide events, secondments, the role of non-academic partners.",
           checks=[_any(["secondment"], "Describe the secondments and what each doctoral candidate learns there."),
                   _any(["transferable", "soft skills", "entrepreneur", "open science"], "Name the transferable skills the candidates will acquire.")]),
        _S("sup", "1.4 Quality of the supervision", 3, ["quality of the supervision", "supervision"], part=P, num="1.4", pages=1.5,
           note="Joint supervision arrangements, the supervisors' experience, how supervision is monitored.",
           checks=[_any(["career development plan", "supervisory board", "joint supervision", "co-supervis"], "Describe joint supervision and the Career Development Plans.")]),
        _S("imp", "2. Impact", 2, ["impact"], part=P, num="2"),
        _S("struct", "2.1 Contribution to structuring doctoral training at the European level and to strengthening European innovation capacity", 3,
           ["contribution to structuring doctoral training", "structuring doctoral training"], part=P, num="2.1", pages=1.5, note="What the network leaves behind: joint programmes, new courses, collaborations with the non-academic sector."),
        _S("career", "2.2 Credibility of the measures to enhance the career perspectives and employability of researchers and contribution to their skills development", 3,
           ["credibility of the measures", "career perspectives", "employability"], part=P, num="2.2", pages=1.5, note="Career perspectives of the doctoral candidates inside and outside academia."),
        _S("dec", "2.3 Suitability and quality of the measures to maximise expected outcomes and impacts, as set out in the dissemination and exploitation plan, including communication activities", 3,
           ["suitability and quality of the measures", "dissemination and exploitation", "dissemination"], part=P, num="2.3", pages=2, note="Dissemination, exploitation and communication, with targets and responsibilities.", checks=[_DEC]),
        _S("mag", "2.4 The magnitude and importance of the project's contribution to the expected scientific, societal and economic impacts", 3,
           ["magnitude and importance", "contribution to the expected"], part=P, num="2.4", pages=1.5, checks=[_all(["scientific", "societal", "economic"], "Cover the scientific, the societal and the economic impacts.")]),
        _S("impl", "3. Quality and Efficiency of the Implementation", 2, ["quality and efficiency of the implementation", "implementation"], part=P, num="3"),
        _S("plan", "3.1 Quality and effectiveness of the work plan, assessment of risks and appropriateness of the effort assigned to work packages", 3, ["quality and effectiveness of the work plan", "work plan"], part=P, num="3.1", pages=5,
           note="Work packages, the individual research projects of the doctoral candidates, deliverables, milestones, a Gantt chart, the risks and their mitigation.", checks=[_GANTT, _RISK]),
        _S("cons", "3.2 Quality, capacity and role of each participant, including hosting arrangements and extent to which the consortium as a whole brings together the necessary expertise", 3,
           ["quality, capacity and role of each participant", "capacity and role", "consortium as a whole"], part=P, num="3.2", pages=3, note="Why each partner is needed, the hosting arrangements, the governance of the network."),
    ]
    return {"id": "msca-dn", "name": "MSCA Doctoral Networks", "short": "MSCA DN", "funder": "European Commission (REA), Horizon Europe", "region": "eu", "format": F_MSCA, "sections": secs,
            "parts": [{"id": "b1", "name": "Part B-1", "pages": 30, "refs_in": True, "note": "30 pages for the three criteria (34 with the start page, table of contents and list of participants); Part B-2 has no limit."}],
            "criteria": [{"name": "Excellence", "weight": 50, "desc": "Research objectives and methodology, training programme, supervision."},
                         {"name": "Impact", "weight": 30, "desc": "Structuring doctoral training, careers, dissemination and communication, size of the impact."},
                         {"name": "Quality and efficiency of the implementation", "weight": 20, "desc": "Work plan, risks, role of each participant."}],
            "scoring": "Each criterion is scored 0–5 (decimals allowed); check the thresholds in the current call.",
            "deadline": "The 2026 call opened on 28 May 2026 and closed in late November 2026. Check the Funding & Tenders Portal for the next one.",
            "rules": ["Part B-1 follows the numbered headings of the template and is limited to 30 pages; evaluators do not read beyond it.",
                      "Part B-2 holds the tables of the participants, the letters of commitment of associated partners and the ethics information."],
            "links": [("MSCA Doctoral Networks (call page)", "https://marie-sklodowska-curie-actions.ec.europa.eu/actions/doctoral-networks"),
                      ("Funding & Tenders Portal: calls and templates", "https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/opportunities/calls-for-proposals")]}


def _erc(kind):
    name = {"stg": "ERC Starting Grant", "cog": "ERC Consolidator Grant", "adg": "ERC Advanced Grant", "syg": "ERC Synergy Grant"}[kind]
    p2 = 10 if kind == "syg" else 7
    secs = [
        _S("abstract", "Abstract", 2, ["abstract", "summary"], part="cover", pages=None, chars=2000,
           note="About half a page (2,000 characters at most): the same text as in the submission form. Clear to a non-specialist evaluator.",
           checks=[_any(["will", "aim", "objective"], "Say in the abstract what the project will do, not only the background.")]),
        _S("part1", "Scientific Proposal, Part I", 2, ["scientific proposal, part i", "scientific proposal part i", "part i", "extended synopsis"], part="b1p1", pages=5,
           note="Up to 5 pages, references excluded: the state of knowledge, the scientific questions and the objectives, and the overall approach. Step 1 evaluators read only this and your CV.",
           tips=["Part I must convince on its own: the big question, why it matters, why now and why you.", "Feasibility details belong in Part II: at Step 1 the evaluators judge the idea and the overall strategy."],
           checks=[_any(["state of the art", "state-of-the-art", "current knowledge", "current state"], "Summarise the current state of knowledge and what is missing."),
                   _any(["objective", "aim", "question"], "State the scientific questions and the objectives explicitly."),
                   _any(["ground-breaking", "groundbreaking", "ambitious", "ambition", "frontier", "beyond the state"], "Make the ambition explicit: what would be ground-breaking if it works.")]),
        _S("cvtr", "Curriculum Vitae and Track Record", 2, ["curriculum vitae and track record", "cv and track record", "curriculum vitae", "track record", "cv"], part="b1cv", pages=4,
           note="One template of up to 4 pages: education, positions, PhD supervisor and postdoc mentors, up to 10 research outputs, selected peer recognition, short explanations if useful.",
           tips=["Choose the 10 outputs that show you can do this project, and say in one line why each matters (narrative explanations are allowed).",
                 "Career breaks and unusual paths can be explained: evaluators are asked to take them into account."]),
        _S("part2", "Scientific Proposal, Part II", 2, ["scientific proposal, part ii", "scientific proposal part ii", "part ii"], part="b2", pages=p2,
           note=f"Up to {p2} pages, references excluded: methodology, work plan, risks and mitigation, and any background not in Part I. Do not repeat Part I."
           + (" Explain also how the PIs work together (collaboration arrangements)." if kind == "syg" else ""),
           checks=[_RISK, _GANTT, _any(["team", "postdoc", "phd student", "person-month", "resources", "budget"], "Explain the team and the resources, and why they fit the work plan."),
                   _any(["method", "approach"], "Describe the methodology in enough detail to judge feasibility.")]
           + ([_any(["synerg", "collaborat", "together"], "Explain why the problem needs all the PIs together and how they will collaborate.")] if kind == "syg" else [])),
        _S("fundid", "Funding ID", 2, ["funding id", "current and pending", "ongoing and submitted grants"], req="required", part="b2x",
           note="Your current grants and pending applications (title, funder, amount, role, relation to this proposal). It does not count in the page limits."),
        _S("refs", "References", 2, ["references", "bibliography"], req="recommended", part="refs", note="References are excluded from the page limits of Part I and Part II."),
    ]
    budget = {"stg": "up to €1.5M for 5 years", "cog": "up to €2M for 5 years", "adg": "up to €2.5M for 5 years", "syg": "up to €10M for 6 years"}[kind]
    dl = {"stg": "StG 2027 closed on 14 October 2026; the next call is expected on a similar date: check the ERC website.",
          "cog": "CoG 2027: deadline 12 January 2027.",
          "adg": "Check the ERC website for the Advanced Grant deadline of the current Work Programme.",
          "syg": "Check the ERC website for the Synergy Grant deadline of the current Work Programme."}[kind]
    elig = {"stg": "From 2027: from the PhD defence up to 10 years after it (extensions for children, illness and some other reasons).",
            "cog": "From 2027: 5 to 15 years after the PhD defence (extensions apply).",
            "adg": "Established leaders with a significant track record of the last 10 years.", "syg": "2 to 4 PIs (one may be based outside Europe)."}[kind]
    return {"id": "erc-" + kind, "name": name, "short": name.replace("ERC ", "ERC ").replace(" Grant", ""), "funder": "European Research Council", "region": "eu", "format": F_ERC, "sections": secs,
            "parts": [{"id": "cover", "name": "Abstract (cover page)", "pages": None, "chars": 2000},
                      {"id": "b1p1", "name": "Part B1: Scientific Proposal Part I", "pages": 5, "note": "References excluded."},
                      {"id": "b1cv", "name": "Part B1: CV and Track Record", "pages": 4},
                      {"id": "b2", "name": "Part B2: Scientific Proposal Part II", "pages": p2, "note": "References and the budget justification excluded."},
                      {"id": "b2x", "name": "Funding ID", "pages": None}],
            "criteria": [{"name": "Excellence: the research project", "weight": None, "desc": "Step 1: importance of the questions, ambition beyond the state of the art, a convincing overall approach. Step 2 also: methodology, work plan, time and resources."},
                         {"name": "Excellence: the Principal Investigator", "weight": None, "desc": "Ability to do ground-breaking research, creative and original thinking, the expertise and capacity to carry out the project."}],
            "scoring": "Excellence is the only criterion. Step 1 reads Part I and the CV; Step 2 reads both parts (with an interview for StG, CoG and SyG). The PI is rated Exceptional, Excellent, Very good, Good or Non-competitive.",
            "duration": f"Budget {budget}, plus extra funds for moving to Europe, large equipment or access to infrastructures. Eligibility: {elig}",
            "deadline": dl,
            "rules": ["Since the 2026 Work Programme the Scientific Proposal has two parts: Part I (5 pages, in B1, read at Step 1) and Part II (" + str(p2) + " pages, in B2, read at Step 2). There is no separate Extended Synopsis any more.",
                      "Page limits are strict and the evaluators need not read beyond them.",
                      "Feasibility is no longer judged at Step 1: put the details of methods and risks in Part II.",
                      "Check the Information for Applicants of your call: the structure changed in 2026 and could change again."],
            "links": [("ERC: apply for a grant", "https://erc.europa.eu/apply-grant"), ("ERC Work Programme 2027", "https://erc.europa.eu/system/files/2026-07/ERC_Work_Programme_2027.pdf"),
                      ("ERC: changes to the 2026 and 2027 Work Programmes", "https://erc.europa.eu/news-events/news/changes-2026-and-2027-work-programmes")]}


def _horizon(kind):
    csa = kind == "csa"
    secs = [
        _S("exc", "1. Excellence", 2, ["excellence"], part="b", num="1"),
        _S("obj", "1.1 Objectives and ambition", 3, ["objectives and ambition", "objectives"], part="b", num="1.1", pages=None if csa else 4,
           note="The objectives (measurable, verifiable, realistic), how they fit the topic, the ambition beyond the state of the art" + ("" if csa else ", and the technology readiness levels where relevant") + ".",
           checks=[_any(["state of the art", "state-of-the-art", "beyond"], "Say how the project goes beyond the state of the art."),
                   _any(["topic", "work programme", "expected outcome", "call"], "Link the objectives to the expected outcomes of the call topic (use its wording).")]),
        _S("meth", "1.2 Methodology", 3, ["methodology", "concept and methodology"], part="b", num="1.2", pages=None if csa else 6,
           note="The concept and methodology, interdisciplinary approaches, the gender dimension, open science practices and research data management.",
           checks=[_GENDER, _OPEN_SCI, _any(["data management plan", "dmp"], "Mention the data management plan (first version due by month 6).")] if not csa else [_OPEN_SCI]),
        _S("imp", "2. Impact", 2, ["impact"], part="b", num="2"),
        _S("path", "2.1 Project's pathways towards impact", 3, ["project's pathways towards impact", "pathways towards impact", "pathways to impact"], part="b", num="2.1", pages=3,
           note="How the results lead to the expected outcomes of the topic and to wider impacts, and what could stand in the way.",
           checks=[_any(["outcome"], "Use the expected outcomes of the call topic and show the path from your results to them.")]),
        _S("max", "2.2 Measures to maximise impact - Dissemination, exploitation and communication", 3,
           ["measures to maximise impact", "dissemination, exploitation and communication", "dissemination"], part="b", num="2.2", pages=3,
           note="The plan for dissemination, exploitation (including IP) and communication, with target groups and concrete measures.", checks=[_DEC]),
        _S("summ", "2.3 Summary", 3, ["summary"], req="optional", part="b", num="2.3", note="Optional since the 2026–2027 template: the canvas of needs, results, measures, target groups, outcomes and impacts."),
        _S("impl", "3. Quality and efficiency of the implementation", 2, ["quality and efficiency of the implementation", "implementation"], part="b", num="3"),
        _S("plan", "3.1 Work plan and resources", 3, ["work plan and resources", "work plan"], part="b", num="3.1", pages=None if csa else 12,
           note="Work packages, deliverables, milestones, risks, staff effort and the tables 3.1a–3.1h; a Gantt chart and a PERT diagram help.",
           checks=[_GANTT, _RISK, _any(["deliverable", "milestone"], "List deliverables and milestones (tables 3.1b and 3.1c).")]),
        _S("cap", "3.2 Capacity of participants and consortium as a whole", 3, ["capacity of participants", "consortium as a whole", "consortium"], part="b", num="3.2", pages=None if csa else 3,
           note="Why each partner is there, how the consortium covers the whole value chain, and what subcontracting or third parties do."),
    ]
    lim = 25 if csa else 40
    return {"id": "he-" + kind, "name": "Horizon Europe " + ("Coordination and Support Action (CSA)" if csa else "Research and Innovation / Innovation Action (RIA, IA)"),
            "short": "Horizon " + kind.upper(), "funder": "European Commission, Horizon Europe", "region": "eu", "format": F_EU, "sections": secs,
            "parts": [{"id": "b", "name": "Part B (technical description)", "pages": lim, "note": f"{lim} pages ({28 if csa else 45} for lump-sum topics), template version of December 2025. Check the topic: some calls set other limits."}],
            "criteria": [{"name": "Excellence", "weight": None, "desc": "Clarity and pertinence of the objectives, ambition, soundness of the methodology (open science, gender dimension)."},
                         {"name": "Impact", "weight": None, "desc": "Credibility of the pathways to the expected outcomes and impacts; quality of the dissemination, exploitation and communication."},
                         {"name": "Quality and efficiency of the implementation", "weight": None, "desc": "Work plan, resources, risks; capacity of the participants and the consortium."}],
            "scoring": "Each criterion is scored 0–5 (threshold 3); overall threshold 10 out of 15. For Innovation Actions, Impact counts 1.5 times for the ranking.",
            "deadline": "Each topic has its own deadline: see the Work Programme 2026–2027 and the topic page on the Funding & Tenders Portal.",
            "rules": ["Since the 2026–2027 template the page limits are shorter (RIA/IA 40, CSA 25) and section 2.3 (summary canvas) is optional.",
                      "Suggested lengths in the template: 2.1 about 3 pages, 2.2 about 3 pages" + ("" if csa else ", 3.1 about 12 pages (17 for lump sum)") + ".",
                      "Use the wording of the topic's expected outcomes: evaluators score against them."],
            "links": [("Funding & Tenders Portal: calls and templates", "https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/opportunities/calls-for-proposals"),
                      ("Horizon Europe Work Programme 2026–2027", "https://research-and-innovation.ec.europa.eu/funding/funding-opportunities/funding-programmes-and-open-calls/horizon-europe/horizon-europe-work-programmes_en")]}


def _nsf(kind):
    career = kind == "career"
    secs = [
        _S("summary", "Project Summary", 2, ["project summary"], part="sum", pages=1,
           note="One page, in three parts with these exact headings: Overview, Intellectual Merit, Broader Impacts. Written in the third person.",
           checks=[_all(["overview", "intellectual merit", "broader impact"], "The Project Summary must have the three headings Overview, Intellectual Merit and Broader Impacts, or NSF returns the proposal without review.")]),
        _S("desc", "Project Description", 2, ["project description"], part="pd", pages=15,
           note="Up to 15 pages: the research, why it matters, what you will do and how" + (", integrated with your education plan" if career else "") + ". No web addresses.",
           checks=[_NOURL]),
        _S("intro", "Introduction and objectives", 3, ["introduction", "objectives", "goals"], req="recommended", part="pd", note="The problem, the objectives and the hypotheses, on the first page."),
        _S("bg", "Background and preliminary work", 3, ["background", "preliminary", "prior work", "related work"], req="recommended", part="pd"),
        _S("plan", "Research plan", 3, ["research plan", "research approach", "approach", "methods", "research design"], req="recommended", part="pd",
           note="The methods, the timeline, the risks and alternatives.", checks=[_RISK]),
    ]
    if career:
        secs.append(_S("edu", "Education plan", 3, ["education plan", "educational plan", "education"], part="pd",
                       note="The education activities, integrated with the research, with how they will be evaluated.",
                       checks=[_any(["integrat"], "Show how research and education are integrated: CAREER reviewers look for it."),
                               _any(["assess", "evaluat"], "Say how you will assess the education activities.")]))
    secs += [
        _S("bi", "Broader Impacts", 3, ["broader impacts", "broader impact"], part="pd",
           note="A separate section with this heading is required: the benefits to society, with concrete activities and how they will be assessed.",
           checks=[_any(["assess", "evaluat", "measure"], "Say how you will assess the broader impacts activities.")]),
        _S("prior", "Results from Prior NSF Support", 3, ["results from prior nsf support", "prior nsf support"], req="recommended", part="pd",
           note="Required if a PI or co-PI had NSF support in the last 5 years: award, amount, period, title, Intellectual Merit and Broader Impacts (as separate headings), publications.",
           checks=[_all(["intellectual merit", "broader impact"], "Results from Prior NSF Support must discuss Intellectual Merit and Broader Impacts under separate headings.")]),
        _S("refs", "References Cited", 2, ["references cited", "references", "bibliography"], part="refs", note="A separate document, with no page limit; give all the authors and the full titles."),
        _S("dmsp", "Data Management and Sharing Plan", 2, ["data management and sharing plan", "data management plan"], part="dmsp", pages=2,
           note="Up to 2 pages: the data and code you produce, their standards, how and when they are shared and preserved."),
        _S("mentor", "Mentoring Plan", 2, ["mentoring plan", "postdoctoral researcher mentoring plan"], req="recommended", part="mentor", pages=1,
           note="Up to 1 page, required if the budget includes postdoctoral researchers or graduate students."),
        _S("fac", "Facilities, Equipment and Other Resources", 2, ["facilities, equipment and other resources", "facilities"], req="recommended", part="fac",
           note="A narrative of the resources that matter for this project, without money amounts."),
        _S("bj", "Budget Justification", 2, ["budget justification"], req="recommended", part="bj", note="Check the page limit in the PAPPG and the solicitation."),
    ]
    if career:
        secs.append(_S("letter", "Departmental Letter", 2, ["departmental letter", "department letter"], req="recommended", part="letter", note="Signed by the department head, with the wording the solicitation asks for."))
    return {"id": "nsf-" + kind, "name": "NSF CAREER" if career else "NSF standard research proposal", "short": "NSF CAREER" if career else "NSF",
            "funder": "U.S. National Science Foundation", "region": "us", "format": F_NSF, "sections": secs,
            "parts": [{"id": "sum", "name": "Project Summary", "pages": 1}, {"id": "pd", "name": "Project Description", "pages": 15},
                      {"id": "dmsp", "name": "Data Management and Sharing Plan", "pages": 2}, {"id": "mentor", "name": "Mentoring Plan", "pages": 1}],
            "criteria": [{"name": "Intellectual Merit", "weight": None, "desc": "The potential to advance knowledge."},
                         {"name": "Broader Impacts", "weight": None, "desc": "The potential to benefit society and contribute to specific societal outcomes."}],
            "scoring": "Reviewers rate Excellent to Poor on both criteria, considering for each: potential, creativity and originality, a well-reasoned plan with a mechanism to assess success, the qualifications of the team, and the resources.",
            "deadline": "Each program and solicitation has its own deadline or accepts proposals at any time: check the solicitation." + (" CAREER deadlines are set in the CAREER solicitation (usually in the summer)." if career else ""),
            "rules": ["The PAPPG (NSF 24-1, still the guide in force in 2026) and the solicitation set the rules; the solicitation wins where they differ.",
                      "The Project Summary needs the three headings Overview, Intellectual Merit and Broader Impacts, and the Project Description a section titled Broader Impacts: without them the proposal is returned without review.",
                      "No web addresses in the Project Description.",
                      "Biographical sketches, Current and Pending (Other) Support and Synergistic Activities are prepared in SciENcv."]
            + (["CAREER: the Project Description integrates research and education; a Departmental Letter is required."] if career else []),
            "links": [("NSF: preparing your proposal", "https://www.nsf.gov/funding/preparing-proposal"), ("NSF PAPPG", "https://www.nsf.gov/policies/pappg")]
            + ([("NSF CAREER program", "https://www.nsf.gov/funding/opportunities/career-faculty-early-career-development-program")] if career else [])}


def _nih(kind):
    rs = {"r01": 12, "r21": 6, "r03": 6, "k": 12, "f": 6}[kind]
    label = {"r01": "NIH R01 Research Project", "r21": "NIH R21 Exploratory/Developmental", "r03": "NIH R03 Small Grant",
             "k": "NIH K award (K01, K08, K23, K99/R00)", "f": "NIH F31/F32 fellowship"}[kind]
    secs = [
        _S("abstract", "Project Summary/Abstract", 2, ["project summary/abstract", "project summary", "abstract"], part="abs",
           note="At most 30 lines: the aims, the methods and how the project matters for public health. No proprietary information."),
        _S("narr", "Project Narrative", 2, ["project narrative", "narrative", "public health relevance"], part="narr", note="Three sentences in plain language: why this matters for public health."),
    ]
    if kind == "f":
        secs += [_S("goals", "Applicant's Background and Goals for Fellowship Training", 2, ["applicant's background and goals", "background and goals", "candidate's goals, preparedness, and potential", "candidate's goals"], part="goals", pages=6,
                    note="The candidate's preparedness and potential, and the training activities and timeline (check the current form: 3 + 3 pages)."),
                 ]
    if kind == "k":
        secs += [_S("cand", "Candidate Information and Goals for Career Development", 2, ["candidate information and goals", "candidate information", "candidate background", "career goals"], part="rs",
                    note="Your background, career goals and the career development plan; counts with the Research Strategy in 12 pages.",
                    checks=[_any(["mentor"], "Describe the mentoring team and what each mentor brings."), _any(["independen"], "Say how the award leads you to an independent research career.")])]
    secs += [
        _S("aims", "Specific Aims", 2, ["specific aims", "research training project specific aims", "aims"], part="aims", pages=1,
           note="One page: the gap, the long-term goal, the objective and central hypothesis, two to four aims, and the expected outcomes and impact.",
           tips=["The Specific Aims page is read by every reviewer: make it stand on its own.", "Give each aim a short active title and a testable hypothesis."],
           checks=[_any(["hypothes"], "State the central hypothesis (or the question, for exploratory work)."), _any(["aim 1", "aim i", "specific aim 1"], "Number the aims (Aim 1, Aim 2…).")]),
        _S("strategy", "Research Strategy" if kind != "f" else "Research Training Project Strategy", 2, ["research strategy", "research training project strategy"], part="rs", pages=rs,
           note=f"Up to {rs} pages" + (" (together with the Candidate Information)" if kind == "k" else "") + ": Significance, Innovation and Approach."),
        _S("sig", "Significance", 3, ["significance"], part="rs", note="The gap, its importance, how the field will change if the aims are reached; rigor of the prior research."),
        _S("inn", "Innovation", 3, ["innovation"], part="rs", req="required" if kind != "f" else "recommended", note="What is new: concepts, methods, technologies."),
        _S("app", "Approach", 3, ["approach"], part="rs",
           note="For each aim: rationale, design and methods, expected outcomes, potential problems and alternatives; rigor (biological variables such as sex), timeline." + (" Preliminary data are not required for an R21." if kind == "r21" else ""),
           checks=[_any(["pitfall", "alternative", "problem", "risk"], "For each aim, give the potential problems and the alternative strategies."),
                   _any(["sex as a biological variable", "biological variable", "sex", "rigor", "rigour", "reproducib"], "Address scientific rigor and relevant biological variables (such as sex): reviewers check them."),
                   _any(["timeline", "timetable", "year 1", "months"], "Add a timeline of the aims.")]),
        _S("refs", "Bibliography and References Cited", 2, ["bibliography and references cited", "references cited", "bibliography", "references"], part="refs", note="No page limit."),
        _S("fac", "Facilities and Other Resources", 2, ["facilities and other resources", "facilities"], req="recommended", part="fac"),
        _S("dmsp", "Data Management and Sharing Plan", 2, ["data management and sharing plan", "data sharing plan", "dms plan"], part="dmsp", pages=2,
           note="Recommended at most 2 pages: the data types, tools and standards, when and where they are shared, access limits, oversight."),
    ]
    if kind in ("r01", "k"):
        secs.append(_S("auth", "Authentication of Key Biological and/or Chemical Resources", 2, ["authentication of key", "authentication"], req="recommended", part="auth", note="Up to 1 page, if key biological or chemical resources are used."))
    parts = [{"id": "abs", "name": "Project Summary/Abstract", "pages": None, "lines": 30}, {"id": "aims", "name": "Specific Aims", "pages": 1},
             {"id": "rs", "name": ("Candidate Information + " if kind == "k" else "") + ("Research Strategy" if kind != "f" else "Research Training Project Strategy"), "pages": rs},
             {"id": "dmsp", "name": "Data Management and Sharing Plan", "pages": 2}]
    if kind == "f":
        parts.insert(0, {"id": "goals", "name": "Applicant's background and goals", "pages": 6})
    crit = [{"name": "Factor 1: Importance of the Research", "weight": None, "desc": "Significance and Innovation; scored 1–9."},
            {"name": "Factor 2: Rigor and Feasibility", "weight": None, "desc": "The Approach; scored 1–9."},
            {"name": "Factor 3: Expertise and Resources", "weight": None, "desc": "Investigators and Environment; rated sufficient, or gaps are named (not scored)."}]
    if kind == "f":
        crit = [{"name": "Candidate's preparedness and potential", "weight": None, "desc": "Scored 1–9."},
                {"name": "Research training plan", "weight": None, "desc": "Scored 1–9."},
                {"name": "Commitment to the candidate", "weight": None, "desc": "Sponsor, mentoring and environment; rated sufficient or not."}]
    if kind == "k":
        crit = [{"name": "Candidate", "weight": None, "desc": "Background, potential to become an independent investigator."},
                {"name": "Career development plan and research plan", "weight": None, "desc": "Fit with the candidate's goals; the science."},
                {"name": "Mentors, environment and institutional commitment", "weight": None, "desc": "Mentoring team and support."}]
    return {"id": "nih-" + kind, "name": label, "short": label.split(" (")[0], "funder": "U.S. National Institutes of Health", "region": "us", "format": F_NIH, "sections": secs, "parts": parts,
            "criteria": crit,
            "scoring": "Overall impact score 1 (best) to 9." + (" Most research grants due from 25 January 2025 on are reviewed with the simplified framework (three factors)." if kind in ("r01", "r21", "r03") else " Check the review criteria in the Notice of Funding Opportunity."),
            "deadline": "Standard due dates (new R01: 5 February, 5 June, 5 October; R21/R03: 16 February, 16 June, 16 October), unless the Notice of Funding Opportunity says otherwise.",
            "rules": ["The Notice of Funding Opportunity (NOFO) wins over the general page limits.",
                      "Research Strategy is organised under Significance, Innovation and Approach; Specific Aims is a separate 1-page attachment.",
                      "Since September 2025 NIH accepts at most six new, renewal, resubmission or revision applications per PI per calendar year, and does not consider applications substantially written by AI as original ideas of the applicant.",
                      "The legacy biosketch has 5 pages; NIH is moving to the Common Form biosketch made in SciENcv (check the NOFO)."],
            "links": [("NIH: page limits", "https://grants.nih.gov/grants/forms_page_limits.htm"), ("NIH: simplified review framework", "https://grants.nih.gov/policy-and-compliance/policy-topics/peer-review/simplifying-review/framework"),
                      ("NIAID: write your research plan", "https://www.niaid.nih.gov/grants-contracts/write-research-plan")]}


def _generic():
    secs = [
        _S("summary", "Summary", 2, ["summary", "abstract", "executive summary"], part="all", note="Half a page: the problem, the objectives, the approach and the expected results.", words=300),
        _S("obj", "Objectives", 2, ["objectives", "aims", "specific aims", "goals"], part="all", note="Measurable objectives (O1, O2…), each with what success looks like."),
        _S("bg", "Background and state of the art", 2, ["background and state of the art", "state of the art", "background"], part="all", note="What is known, what is missing, why now."),
        _S("meth", "Methodology", 2, ["methodology", "methods", "approach", "research plan"], part="all", note="How each objective is reached, with alternatives.", checks=[_OPEN_SCI]),
        _S("plan", "Work plan and timeline", 2, ["work plan and timeline", "work plan", "timeline", "timetable"], part="all", note="Work packages, deliverables, milestones, a Gantt chart.", checks=[_GANTT]),
        _S("risk", "Risks and mitigation", 2, ["risks and mitigation", "risks", "risk management"], part="all", checks=[_RISK]),
        _S("team", "Team and environment", 2, ["team and environment", "team", "research environment", "host institution"], part="all"),
        _S("impact", "Expected impact and dissemination", 2, ["expected impact and dissemination", "expected impact", "impact", "dissemination"], part="all", checks=[_DEC]),
        _S("budget", "Budget justification", 2, ["budget justification", "budget"], req="recommended", part="all"),
        _S("refs", "References", 2, ["references", "bibliography"], req="recommended", part="refs"),
    ]
    return {"id": "generic", "name": "Other funder (generic layout)", "short": "Generic", "funder": "", "region": "other", "format": F_GEN, "sections": secs,
            "parts": [{"id": "all", "name": "Proposal", "pages": None, "note": "Type the page limit of your call."}],
            "criteria": [{"name": "Excellence", "weight": None, "desc": "Quality and originality of the research, soundness of the method."},
                         {"name": "Impact", "weight": None, "desc": "What changes if it works, and for whom."},
                         {"name": "Implementation", "weight": None, "desc": "Work plan, team, resources, risks."}],
            "scoring": "Most funders score excellence, impact and implementation in some form: check your call.",
            "deadline": "", "rules": ["A general layout that fits most national and foundation calls: rename the headings to those of your call (the check recognises the usual synonyms)."],
            "links": []}


SCHEMES = {}
for _s in [_msca_pf(), _msca_dn(), _erc("stg"), _erc("cog"), _erc("adg"), _erc("syg"), _horizon("ria"), _horizon("csa"),
           _nsf("std"), _nsf("career"), _nih("r01"), _nih("r21"), _nih("r03"), _nih("k"), _nih("f"), _generic()]:
    SCHEMES[_s["id"]] = _s
REGIONS = [("eu", "Europe"), ("us", "United States"), ("other", "Other")]


def schemes() -> list:
    return [{"id": s["id"], "name": s["name"], "funder": s["funder"], "region": s["region"]} for s in SCHEMES.values()]


def get(sid: str) -> dict:
    return SCHEMES.get(sid) or SCHEMES["generic"]


def info(sid: str, pages: dict | None = None) -> dict:
    """What the page shows about a scheme: parts with limits (the person's own limits win), format, criteria, rules, links."""
    s = get(sid)
    pages = pages or {}
    parts = [{**p, "pages": pages.get(p["id"]) or p.get("pages"), "typical": p.get("pages")} for p in s["parts"]]
    return {"id": s["id"], "name": s["name"], "funder": s["funder"], "region": s["region"], "format": s["format"], "parts": parts,
            "criteria": s["criteria"], "scoring": s["scoring"], "deadline": s["deadline"], "duration": s.get("duration", ""), "rules": s["rules"],
            "links": [{"label": a, "url": b} for a, b in s["links"]], "checked": CHECKED,
            "sections": [{"id": x["id"], "title": x["title"], "lvl": x["lvl"], "req": x["req"], "part": x["part"], "pages": x["pages"], "note": x["note"], "tips": x["tips"]} for x in s["sections"]]}


# ---------------------------------------------------------------- finding the sections in the text
def _norm(t: str) -> str:
    t = re.sub(r"</?u>|~~|==(?:\{[a-z]+\})?|\{/?[a-z]*\}|\{[\d.]+pt\}|\{(?:font|box|panels):[\w %]+\}", "", t or "")      # underline, strikethrough, colors, size
    t = (t or "").lower().replace("’", "'").replace("**", "").replace("–", "-").replace("—", "-")
    t = re.sub(r"^\s*(?:section\s+)?(?:[0-9]+(?:\.[0-9]+)*\.?|[ivx]+\.|[a-z]\))\s*", "", t)       # leading numbering: 1.1, 2., iv., a)
    t = re.sub(r"\s*\((?:max(?:imum)?|up to|\d+)[^)]*\)\s*$", "", t)                              # "(max 5 pages)"
    return re.sub(r"[^a-z0-9'/, \-]+", " ", t).strip(" -,")


def _num(t: str) -> str:
    m = re.match(r"^\s*(?:section\s+)?([0-9]+(?:\.[0-9]+)*)\.?(?:\s|$)", (t or "").replace("**", ""))
    return m.group(1) if m else ""


_ALIGN = re.compile(r"^((?:#{1,6}[ \t]+|[ \t]*(?:[-*+]|\d+[.)])[ \t]+|>[ \t]?)?)[ \t]*(?:\{list:\w+\}[ \t]*(?:\{(?:left|center|right|justify)\}[ \t]*)?|\{(?:left|center|right|justify)\}[ \t]*)", re.M)      # the layout marks (docexport.py)
_WIDTH = re.compile(r"(?<=\))\{\d{1,3}%[^{}\n]{0,60}\}")
_BREAK = re.compile(r"^<!-- (?:page break|page numbers: [1iI](?: from \d{1,5})?|/?landscape) -->[ \t]*$", re.M)


_BOXLN = re.compile(r"^<!-- (?:box: [\w ]+|/box) -->[ \t]*(?:\n|$)", re.M)          # the lines around a box (docexport.py)
_BOXEND = re.compile(r"^<!-- /box -->", re.M)


def no_marks(text: str) -> str:
    return _WIDTH.sub("", _ALIGN.sub(r"\1", text or ""))


def headings(text: str) -> list:
    """[(line_index, level, title)] of the Markdown headings."""
    out = []
    for i, line in enumerate((text or "").split("\n")):
        m = re.match(r"^(#{1,4})\s+(.+?)\s*#*\s*$", _ALIGN.sub(r"\1", line))
        if m:
            out.append((i, len(m.group(1)), m.group(2).strip()))
    return out


def _match(heads, sec, used):
    for i, _lv, t in heads:
        if i in used:
            continue
        n = _norm(t)
        if any(n == s or n.startswith(s + " ") or n.startswith(s + ",") or n.startswith(s + ":") for s in sec["syn"]):
            return i
    if sec["num"]:
        for i, _lv, t in heads:
            if i not in used and _num(t) == sec["num"]:
                return i
    return None


def locate(text: str, s: dict) -> dict:
    """section id -> heading line. Sections are looked for in the scheme's order, each heading used once
    (so that 'Impact' as a criterion and '2.2 … impact' are told apart)."""
    heads = headings(text)
    used, out = set(), {}
    # the long titles first, the generic ones (Impact, Approach) last
    for sec in sorted(s["sections"], key=lambda x: -max(len(y) for y in x["syn"])):
        ln = _match(heads, sec, used)
        if ln is not None:
            out[sec["id"]] = ln
            used.add(ln)
    return out


_TAB = re.compile(r"^<!-- tab: .*? -->$")      # the first line of a tab (docs.js): a section never goes on into the next tab


def _tab_end(lines, ln, end):
    return next((i for i in range(ln + 1, end) if _TAB.match(lines[i])), end)


def _span(lines, heads, ln):
    lv = next(l for i, l, _t in heads if i == ln)
    end = len(lines)
    for i, l, _t in heads:
        if i > ln and l <= lv:
            end = i
            break
    return ln + 1, _tab_end(lines, ln, end)


def _own(lines, heads, ln):
    """The lines of a section up to its first sub-heading."""
    end = len(lines)
    for i, _l, _t in heads:
        if i > ln:
            end = i
            break
    return ln + 1, _tab_end(lines, ln, end)


# ---------------------------------------------------------------- how much room the text takes, in the scheme's format
_IMG = re.compile(r"!\[[^\]\n]*\]\(img:[0-9a-f]{16}\)")
_CITE = re.compile(r"\[([^\]\n]{0,60}?-?@[^\]\n]{1,2000})\](?!\()")
_BAREC = re.compile(r"(?<![\w@.\-/])@[A-Za-z][A-Za-z0-9]*(?![\w@])")
_NOTE = re.compile(r"^\s*\[[^\]\n]*\]\s*$")
PAPER = {"A4": (210.0, 297.0), "letter": (215.9, 279.4)}


def _clean(s: str) -> str:
    s = _IMG.sub("", s)
    s = _CITE.sub("[12]", s)
    s = _BAREC.sub("Smith (2020)", s)
    s = re.sub(r"\{(?:font|box|panels):[\w %]+\}|\{/?[a-z]*[^}\n]{0,12}\}", "", s)
    s = re.sub(r"</?u>|[*_`=~]+", "", s)
    s = re.sub(r"\[([^\]\n]+)\]\([^)\n]+\)", r"\1", s)
    return s


def metrics(fmt: dict) -> dict:
    w, h = PAPER.get(fmt.get("paper"), PAPER["A4"])
    t, r, b, l = fmt.get("margins") or [20, 20, 20, 20]
    em = fmt.get("pt", 11) * 0.3528                       # mm
    cw = em * (0.43 if fmt.get("family") == "serif" else 0.47)          # average width of a character (Times, Arial), measured
    lh = em * 1.15 * float(fmt.get("spacing") or 1)
    return {"cpl": max(20.0, (w - l - r) / cw), "lpp": max(10.0, (h - t - b) / lh)}


_SIZE = re.compile(r"\{([\d.]+)pt\}(.+?)\{/pt\}")          # {14pt}text{/pt} (docexport.py)


def _rows(s: str, width: float, pt: float) -> float:
    """The lines that a piece of text takes; a piece with a size of its own needs more (or less) room, in width and in height."""
    wide, tall = float(len(_clean(_SIZE.sub("", s)))), 0.0
    for m in _SIZE.finditer(s):
        r = float(m.group(1)) / pt
        w = len(_clean(m.group(2))) * r
        wide += w
        tall += w / width * (r - 1)
    return max(0.1, math.ceil(wide / width) + tall) if wide else 0.0


def lines_of(md: str, fmt: dict) -> float:
    """About how many printed lines this Markdown takes in the format (headings, lists, tables and pictures included)."""
    M = metrics(fmt)
    cpl, lpp, pt = M["cpl"], M["lpp"], float(fmt.get("pt") or 11)
    total, para = 0.0, []

    def flush():
        nonlocal total, para
        if para:
            total += _rows(" ".join(para), cpl, pt) + 0.35
            para = []
    nbox = len(_BOXEND.findall(md or ""))
    rows = [x for x in re.sub(r"<!--.*?-->", "", _BOXLN.sub("", no_marks(md)), flags=re.S).split("\n")]
    k = empty = 0
    while k < len(rows):
        ln = rows[k].rstrip()
        s = ln.strip()
        if s:
            total += max(0, empty - 1) if total else 0         # the first empty line only separates two paragraphs, the others stay in the document
        empty = 0 if s else empty + 1
        if not s or _NOTE.match(s) or s in ("<!-- authors -->", "<!-- /authors -->"):
            flush()
        elif s.startswith("#"):
            flush()
            total += 1.9
        elif _IMG.fullmatch(s):
            flush()
            total += lpp / 3                               # a picture: about a third of a page
        elif s.startswith("|"):
            flush()
            ncol = max(1, s.strip("|").count("|") + 1)
            if not re.match(r"^\|?[\s:\-|]+\|?$", s):
                cells = [c.strip() for c in s.strip("|").split("|")]
                total += max(1, max(_rows(c, max(4.0, cpl / ncol - 2), pt) for c in cells)) + 0.25
        elif re.match(r"^\s*([-*+]|\d+[.)])\s+", ln):
            flush()
            total += _rows(re.sub(r"^\s*([-*+]|\d+[.)])\s+", "", ln), cpl - 4, pt) + 0.1
        else:
            para.append(s)
        k += 1
    flush()
    return total + 1.5 * nbox          # the room around the text of a box


def pages_of(md: str, fmt: dict) -> float:
    return lines_of(md, fmt) / metrics(fmt)["lpp"]


def pages_from(at: float, md: str, fmt: dict, extra: float = 0) -> float:
    """Where the text ends (in pages) when it starts at page position `at`: a page break leaves the rest of the page empty. A break with nothing after it doesn't count."""
    for k, chunk in enumerate(_BREAK.split(md or "")):
        n = pages_of(chunk, fmt)
        if k and n:
            at = math.ceil(at - 1e-9)
        at += n + (0 if k else extra)
    return at


def words_of(t: str) -> int:
    import docexport
    t = docexport.math_out(t, lambda _x: " x ")[0]          # a formula is one word
    t = re.sub(r"<!--.*?-->", " ", no_marks(t), flags=re.S)
    t = re.sub(r"\{(?:box|panels):[\w %]+\}|\{/box\}", "", t)
    t = _IMG.sub(" ", t.replace("\u2060", "").replace("<br>", " "))
    t = _BAREC.sub(" x", _CITE.sub(" ", t))
    t = re.sub(r"^\s*\[[^\]\n]*\]\s*$", " ", t, flags=re.M)
    t = re.sub(r"^[#>\-\*\d\.\s|]+(?=\S)", "", t, flags=re.M)
    t = re.sub(r"[*_`|]+", " ", re.sub(r"</?(?:u|su[bp])>", "", t))
    return len(re.findall(r"[^\s]+", t))


def n_refs(text: str) -> int:
    import docexport
    return len({k for g in _CITE.findall(text or "") for _p, _n, k, _l in docexport._segments(g) if k} | {x[1:] for x in _BAREC.findall(text or "")})


# ---------------------------------------------------------------- the check
def _check_one(c: dict, body: str) -> bool:
    body = "\n".join(l for l in body.split("\n") if not _NOTE.match(l))
    low = " " + re.sub(r"\s+", " ", _clean(body).lower()) + " "
    if c.get("any"):
        return any(p in low for p in c["any"])
    if c.get("all"):
        return all(p in low for p in c["all"])
    if c.get("table"):
        return bool(re.search(r"^\s*\|.*\|\s*$", body, re.M)) or bool(_IMG.search(body))
    if c.get("nourl"):
        return not re.search(r"https?://|www\.", body)
    return True


def check(text: str, sid: str, pages: dict | None = None) -> dict:
    """Sections found (with words and estimated pages), parts against their page limits, and suggestions."""
    s = get(sid)
    I = info(sid, pages)
    fmt = s["format"]
    lines = (text or "").split("\n")
    heads = headings(text)
    found = locate(text, s)
    order = [found.get(x["id"]) for x in s["sections"]]
    # out of order: a found section whose heading comes before the one of an earlier section of the scheme
    seen_max, out_of_order = -1, set()
    for x, ln in zip(s["sections"], order):
        if ln is None:
            continue
        if ln < seen_max:
            out_of_order.add(x["id"])
        seen_max = max(seen_max, ln)
    secs, tips = [], []
    per_part = {}
    for x in s["sections"]:
        ln = found.get(x["id"])
        row = {"id": x["id"], "title": x["title"], "lvl": x["lvl"], "req": x["req"], "part": x["part"], "note": x["note"], "tips": x["tips"], "budget": x["pages"],
               "state": "missing" if ln is None else ("order" if x["id"] in out_of_order else "ok"), "words": None, "pages": None, "advice": []}
        if ln is not None:
            a, b = _span(lines, heads, ln)
            body = "\n".join(lines[a:b])
            own_a, own_b = _own(lines, heads, ln)
            own = "\n".join(lines[own_a:own_b])
            row["words"] = words_of(body)
            row["pages"] = round(pages_of(body, fmt) + 1.9 / metrics(fmt)["lpp"], 2)
            row["empty"] = row["words"] < 15
            if x.get("chars"):
                row["chars"] = len(re.sub(r"\s+", " ", _clean(own)).strip())
                row["maxchars"] = x["chars"]
                if row["chars"] > x["chars"]:
                    row["advice"].append(f"{row['chars'] - x['chars']:,} characters over the {x['chars']:,} allowed.")
            if x.get("words") and row["words"] > x["words"]:
                row["advice"].append(f"{row['words'] - x['words']} words over the {x['words']} suggested.")
            if row["words"] >= 15:
                for c in x["checks"]:
                    if not _check_one(c, body):
                        row["advice"].append(c["msg"])
            if any(_NOTE.match(l) for l in lines[own_a:own_b]) and row["words"] >= 15:
                row["advice"].append("The note in [brackets] from the template is still there: delete it when the section is written.")
            if x["pages"] and row["pages"] > x["pages"] * 1.35 and row["words"] >= 15:
                row["advice"].append(f"About {row['pages']:.1f} pages, against the {x['pages']:g} usually given to it: check the balance with the other sections.")
            # pages of each part: the top-level sections only (a sub-section is inside its parent's span)
            parent_found = any(found.get(y["id"]) is not None and y["part"] == x["part"] and y["lvl"] < x["lvl"] and found[y["id"]] < ln and
                               _span(lines, heads, found[y["id"]])[1] > ln for y in s["sections"])
            if not parent_found:
                per_part[x["part"]] = pages_from(per_part.get(x["part"], 0), body, fmt, 1.9 / metrics(fmt)["lpp"])
        secs.append(row)
    nr = n_refs(text)
    parts = []
    for p in I["parts"]:
        used = per_part.get(p["id"])
        if used is not None and p.get("refs_in") and nr:
            used += (nr * 1.6 + 2) / metrics(fmt)["lpp"]          # the reference list printed at the end of the part
        row = {**p, "used": round(used, 1) if used is not None else None}
        if used is not None and p.get("pages"):
            row["state"] = "over" if used > p["pages"] else "near" if used > p["pages"] * 0.92 else "ok"
            if used > p["pages"]:
                tips.append(f"{p['name']} takes about {used:.1f} pages against a limit of {p['pages']:g}: shorten it before submitting (evaluators may not read beyond the limit).")
        parts.append(row)
    short = lambda x: next((y["num"] for y in s["sections"] if y["id"] == x["id"] and y["num"]), "") or x["title"]
    missing = [x for x in secs if x["state"] == "missing" and x["req"] == "required"]
    if missing and len(missing) < len(secs):
        tips.append(f"{len(missing)} required section{'s' if len(missing) > 1 else ''} missing: " + ", ".join(short(x) for x in missing[:4]) + (" and others." if len(missing) > 4 else "."))
    spans = {x["id"]: _span(lines, heads, found[x["id"]]) for x in s["sections"] if x["id"] in found}
    has_child = {a for a, (sa, sb) in spans.items() for b, ln in found.items() if b != a and sa <= ln < sb}
    empty = [short(x) for x in secs if x["state"] != "missing" and x.get("empty") and x["id"] not in has_child]
    if empty and len(empty) < len([x for x in secs if x["state"] != "missing"]):
        tips.append("Still to write: " + ", ".join(empty[:5]) + (" and others." if len(empty) > 5 else "."))
    if out_of_order:
        tips.append("Some sections are not in the template's order (marked ↕): evaluators look for them in that order.")
    return {"scheme": I, "sections": secs, "parts": parts, "tips": tips, "refs": nr, "words": words_of(text), "pages": round(pages_from(0, text, fmt), 1)}


# ---------------------------------------------------------------- writing headings
def add_missing(text: str, sid: str, only_required: bool = False, only: str = "") -> str:
    """The text with an empty heading (and a note on what to write) for each missing section, in the scheme's order."""
    s = get(sid)
    text = text or ""
    for k, sec in enumerate(s["sections"]):
        if only and sec["id"] != only:
            continue
        if not only and only_required and sec["req"] != "required":
            continue
        found = locate(text, s)
        if sec["id"] in found:
            continue
        lines = text.split("\n")
        heads = headings(text)
        at = None
        for kk in range(k - 1, -1, -1):          # the nearest earlier section of the scheme that exists
            prev = s["sections"][kk]
            if prev["id"] in found:
                at = (found[prev["id"]], prev)
                break
        group = not sec["note"] and k + 1 < len(s["sections"]) and s["sections"][k + 1]["lvl"] > sec["lvl"]
        note = sec["note"] or "to write"
        if sec["pages"]:
            note += f" (about {sec['pages']:g} page{'s' if sec['pages'] != 1 else ''})"
        block = ["", "#" * sec["lvl"] + " " + sec["title"], ""] + ([] if group else [f"[{note}]", ""])
        if at is None:
            first = next((i for i, lv, _t in heads if lv == 1), None)
            nxt = [i for i, _lv, _t in heads if first is None or i > first]
            idx = nxt[0] if nxt else len(lines)
        else:
            ln, prev = at
            if prev["lvl"] < sec["lvl"]:        # the parent: right after its own text
                idx = _own(lines, heads, ln)[1]
            else:                                # a sibling or a deeper one: after its whole span…
                idx = _span(lines, heads, ln)[1]
            later = [found[y["id"]] for y in s["sections"][k + 1:] if y["id"] in found and found[y["id"]] > ln]
            if later:                            # …but before the sections that come after it in the scheme
                idx = min(idx, min(later))
        lines[idx:idx] = block
        text = "\n".join(lines)
    return re.sub(r"\n{3,}", "\n\n", text).strip("\n") + "\n"


def part_tabs(text: str, sid: str) -> str:
    """The text with a tab (a separate page in the editor, a new page in the Word export) for each part of the proposal:
    a tab line before the first heading of every part. Nothing changes when the text already has tabs or one part only."""
    s = get(sid)
    text = text or ""
    if any(_TAB.match(l) for l in text.split("\n")):
        return text
    names = {p["id"]: p["name"] for p in s["parts"]}
    names.update({k: f"Part B-{k[1]}" for k in ("b1", "b2", "b3") if k not in names and any(x["part"] == k for x in s["sections"])})
    found = locate(text, s)
    by_line = sorted((ln, sec) for sec in s["sections"] for k, ln in found.items() if k == sec["id"])
    starts, last = [], None
    for ln, sec in by_line:
        part = sec["part"] or ""
        if part and part != last:
            starts.append((ln, names.get(part) or re.sub(r"^\s*[0-9.]+\s*", "", sec["title"])))
            last = part
    if len({n for _ln, n in starts}) < 2:
        return text
    lines = text.split("\n")
    for k, (ln, name) in enumerate(reversed(starts)):
        at = 0 if k == len(starts) - 1 else ln          # the first part takes the title with it
        clean_name = " ".join(name.replace("<!--", "").replace("-->", "").split())[:80]
        lines[at:at] = [f"<!-- tab: {clean_name} -->"] if at == 0 else ["", f"<!-- tab: {clean_name} -->"]
    out = "\n".join(lines)
    return re.sub(r"\n{3,}(?=<!-- tab: )", "\n\n", out)


def template(title: str, sid: str, required_only: bool = False) -> str:
    t = " ".join((title or "").split()) or "Title"
    return add_missing(f"# {t}\n", sid, required_only)


# ---------------------------------------------------------------- importing a draft
def from_lines(lines: list, sid: str) -> str:
    """Lines read from a Word/PDF/text file -> Markdown, with the scheme's sections as headings.
    lines: [(text, kind)] with kind 'h' heading, 'b' bullet, '' text (as cv.py reads files)."""
    s = get(sid)
    out, para = [], []
    title = ""

    def flush():
        if para:
            out.append(" ".join(para))
            out.append("")
            para.clear()

    def heading_for(t):
        n = _norm(t)
        num = _num(t)
        if len(n) > 160 or not n:
            return None
        for sec in s["sections"]:
            if any(n == y or n.startswith(y + " ") or n.startswith(y + ",") for y in sec["syn"]) or (sec["num"] and num == sec["num"] and len(n) < 200):
                return sec
        return None
    last_head = None          # [index in out, section] of the heading just written: a PDF wraps long titles on two lines
    for text, kind in lines:
        t = (text or "").strip()
        if not t:
            flush()
            continue
        if last_head and not para and out and out[-1] == "":
            k, hs = last_head
            cur = re.sub(r"^#+\s+", "", out[k])
            full = _norm(hs["title"])
            if len(_norm(cur)) < len(full) and full.startswith(_norm(cur + " " + t)):
                out[k] = out[k] + " " + t
                continue
        last_head = None
        if not title and not out and not para and kind != "b" and len(t) < 150 and not heading_for(t):
            title = t.replace("**", "")
            continue
        sec = heading_for(t)
        strong = sec and (kind == "h" or (len(t) < 200 and not re.search(r"[.,;]$", t) and
                                          (_norm(t) in sec["syn"] or _norm(t) == _norm(sec["title"]) or (sec["num"] and _num(t) == sec["num"]))))
        if strong:
            flush()
            out += ["#" * sec["lvl"] + " " + t.replace("**", ""), ""]
            last_head = [len(out) - 2, sec]
        elif kind == "h":
            flush()
            if not title and not out:
                title = t
            else:
                out += ["### " + t, ""]
        elif kind == "b":
            flush()
            out.append("- " + t)
        else:
            if para and re.search(r"[.!?:]$", para[-1]) and len(para[-1]) < 60:
                flush()
            if para and para[-1].endswith("-") and t[:1].islower():      # a word broken across two lines of a PDF
                para[-1] = para[-1][:-1] + t
            else:
                para.append(t)
    flush()
    body = re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()
    return f"# {title or 'Grant proposal'}\n\n{body}\n"


def clean(raw) -> dict:
    """The grant settings as stored with a document: the scheme and the page limits the person typed."""
    raw = raw if isinstance(raw, dict) else {}
    sid = str(raw.get("scheme") or "")
    if sid not in SCHEMES:
        return {}
    lim = {}
    for k, v in (raw.get("pages") or {}).items():
        try:
            v = float(v)
        except (TypeError, ValueError):
            continue
        if 0 < v <= 500 and re.fullmatch(r"[a-z0-9]{1,12}", str(k)):
            lim[str(k)] = v
    return {"scheme": sid, "pages": lim}
