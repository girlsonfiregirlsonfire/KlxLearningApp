"""Détection légère de la langue d'une question (sans dépendance): sert d'indice au modèle,
au sens d'écriture (RTL) et à la voix de lecture côté navigateur.

Langues: ar-TN (derja tunisienne, en lettres arabes ou en « arabizi » latin avec chiffres 3/7/9/5),
ar (arabe standard), fr, en, pt-BR, pt-PT.
"""
from __future__ import annotations

import re

LANG_NAMES = {
    "ar-TN": "Tunisian Arabic (Derja)",
    "ar": "Modern Standard Arabic",
    "fr": "French",
    "en": "English",
    "pt-BR": "Brazilian Portuguese",
    "pt-PT": "European Portuguese",
}

_ARABIC = re.compile(r"[؀-ۿ]")
_WORD = re.compile(r"[\w']+", re.UNICODE)

# Marqueurs fréquents de la derja (lettres arabes)
_TN_ARABIC = {
    "شنوة", "شنوا", "شنية", "شني", "برشا", "برشة", "ياسر", "نحب", "تحب", "يحب", "كيفاش", "علاش", "وقتاش",
    "توا", "تو", "باش", "متاع", "متاعي", "متاعك", "متاعنا", "فما", "ماكش", "مانيش", "نجم", "تنجم", "زادة",
    "بالله", "عيشك", "يعيشك", "هاذا", "هاذي", "هاكا", "قداش", "وين", "اشنوة", "نعمل", "نقرا", "خدمة", "الخدمة",
    "بش", "ماو", "فيسع", "برك", "مازال", "ديما", "حاجة", "شبيه", "علاه", "لازمني", "يلزمني",
}
# Arabizi tunisien (lettres latines)
_TN_LATIN = {
    "chnowa", "chnoua", "chniya", "chneya", "chnia", "barcha", "barsha", "yesser", "yasser", "nheb", "theb", "n7eb",
    "t7eb", "kifech", "kifeh", "3lech", "3leh", "waqtech", "wa9tech", "taw", "tawa", "bech", "besh", "mte3", "mta3",
    "mte3i", "mta3i", "famma", "fama", "ena", "inti", "enti", "howa", "hiya", "a7na", "ahna", "najem", "nejem",
    "tnajem", "zeda", "zada", "3aychek", "y3aychek", "chbih", "9adech", "qadech", "win", "wen", "khedma",
    "lazem", "lezem", "lazmni", "ya5i", "yakhi", "behi", "bahi", "mezel", "mazel", "dima", "7aja", "haja",
    "brabi", "nkamel", "nkammel", "na3mel", "na3ml", "ta3", "mte3ek", "3andi", "3andek", "ma3andich",
}
_FR = {"le", "la", "les", "des", "est", "mon", "ma", "mes", "quel", "quelle", "quels", "quelles", "pour", "avec",
       "équipe", "formation", "formations", "conformité", "quand", "combien", "je", "suis", "vous", "nous", "et",
       "du", "une", "un", "dans", "qui", "sont", "échéance", "prochaine", "statut", "c'est", "qu'est", "ai", "dois"}
_EN = {"the", "is", "my", "what", "which", "when", "how", "are", "team", "training", "trainings", "compliance",
       "deadline", "next", "do", "i", "have", "of", "and", "who", "status", "show", "list", "many", "me", "should"}
_PT = {"o", "os", "as", "meu", "minha", "meus", "minhas", "qual", "quais", "quando", "quantos", "quantas", "não",
       "nao", "está", "esta", "são", "sao", "é", "formação", "formações", "treinamento", "treinamentos", "equipe",
       "equipa", "prazo", "próximo", "proximo", "conformidade", "eu", "tenho", "preciso", "do", "da", "dos", "das",
       "um", "uma", "para", "com", "você", "voce", "vocês", "tu", "estou", "fazer", "situação", "obrigatórias"}
_PT_BR = {"você", "voce", "vocês", "treinamento", "treinamentos", "equipe", "time", "gente", "tá", "ta", "pra",
          "cadê", "legal", "beleza", "registro", "celular", "estou", "fazendo"}
_PT_PT = {"tu", "equipa", "formação", "formações", "estás", "tens", "fazer", "telemóvel", "registo", "vós",
          "connosco", "a fazer", "consigo"}


def detect_language(text: str) -> str:
    t = (text or "").strip()
    if not t:
        return "en"
    words = [w.lower() for w in _WORD.findall(t)]
    if _ARABIC.search(t):
        tn = sum(1 for w in words if w in _TN_ARABIC or (len(w) > 2 and w.lstrip("و") in _TN_ARABIC))
        return "ar-TN" if tn >= 1 else "ar"
    # Arabizi: mots derja connus, ou chiffres collés à des lettres (3=ع, 7=ح, 9=ق, 5=خ, 2=ء)
    arabizi_digits = sum(1 for w in words if re.search(r"[a-z][2579]|[2579][a-z]", w) and not re.fullmatch(r"[a-z]?\d+[a-z]{0,2}", w))
    tn = sum(1 for w in words if w in _TN_LATIN)
    if tn >= 2 or (tn >= 1 and arabizi_digits >= 1) or arabizi_digits >= 2:
        return "ar-TN"
    scores = {
        "fr": sum(1 for w in words if w in _FR) + (2 if re.search(r"[éèêàùç]|qu'|c'est", t.lower()) else 0),
        "en": sum(1 for w in words if w in _EN),
        "pt": sum(1 for w in words if w in _PT) + (2 if re.search(r"[ãõ]|ção|ções", t.lower()) else 0),
    }
    best = max(scores, key=lambda k: scores[k])
    if tn and scores[best] <= tn:
        return "ar-TN"
    if scores[best] == 0:
        return "en"
    if best == "pt":
        br = sum(1 for w in words if w in _PT_BR)
        pt = sum(1 for w in words if w in _PT_PT)
        return "pt-PT" if pt > br else "pt-BR"
    return best


def uses_latin_script(text: str) -> bool:
    return not _ARABIC.search(text or "")
