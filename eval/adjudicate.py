"""Answer key = draft labels (Gemma 4 31B, every service x case) + hand review of every disagreement
with the agent (disagree.txt). Classes: Y (eligible on stated facts), M (one or two unknown facts),
N (not eligible), U (open to everyone / not tailored: hotlines, legal counselling, general campaigns),
R (already receiving). Tailored metrics use Y only; U and R are reported separately."""
import json
draft = json.load(open("gold_draft.json", encoding="utf-8"))
U = {  # open to (almost) anyone; not a "benefit you can miss" for this person
 "WLF00006295","WLF00006315","WLF00006331","WLF00003169","WLF00000031","WLF00003264","WLF00001100","WLF00001133",
 "WLF00006267","WLF00001083","WLF00006308","WLF00006309","WLF00006311","WLF00003251","WLF00001149","WLF00006229",
 "WLF00003200","WLF00001141","WLF00003236","WLF00003204","WLF00003263","WLF00000028","WLF00003242","WLF00001176",
 "WLF00000896","WLF00006324","WLF00001098","WLF00000059","WLF00003184","WLF00000089","WLF00004658","WLF00003225",
}
FIX = {
 "c1": {"WLF00004649": "M", "WLF00003191": "M", "WLF00003213": "Y", "WLF00003240": "Y"},
 "c2": {"WLF00001164": "R", "WLF00004649": "M", "WLF00006224": "Y", "WLF00003213": "Y", "WLF00003240": "Y"},
 "c3": {"WLF00000102": "Y", "WLF00001089": "Y", "WLF00004637": "Y", "WLF00006227": "Y", "WLF00003257": "Y",
        "WLF00000076": "Y", "WLF00000055": "Y", "WLF00003176": "Y", "WLF00000049": "Y", "WLF00005444": "M",
        "WLF00001128": "Y", "WLF00006226": "M", "WLF00006265": "M", "WLF00001138": "M", "WLF00003258": "M",
        "WLF00001107": "Y", "WLF00003283": "Y", "WLF00001120": "Y", "WLF00001103": "N", "WLF00003227": "Y",
        "WLF00006332": "M", "WLF00001182": "Y", "WLF00000946": "Y", "WLF00001119": "N", "WLF00003201": "M",
        "WLF00003218": "M", "WLF00003240": "Y", "WLF00001155": "N", "WLF00003213": "Y", "WLF00006224": "Y",
        "WLF00001164": "Y", "WLF00000062": "M", "WLF00004663": "M", "WLF00001147": "N"},
 "c4": {},
 "c5": {"WLF00003238": "Y", "WLF00001164": "M", "WLF00006260": "M", "WLF00001143": "Y", "WLF00001169": "Y",
        "WLF00004638": "Y", "WLF00000102": "R", "WLF00000074": "Y", "WLF00006251": "Y", "WLF00006299": "Y",
        "WLF00004637": "Y", "WLF00006227": "Y", "WLF00004649": "M", "WLF00003189": "M", "WLF00000062": "M",
        "WLF00000888": "M", "WLF00000066": "Y", "WLF00000067": "Y", "WLF00006226": "M", "WLF00003257": "Y",
        "WLF00005444": "M", "WLF00003190": "M", "WLF00006265": "M", "WLF00003211": "Y", "WLF00003249": "M",
        "WLF00003240": "Y", "WLF00001062": "Y", "WLF00001093": "Y", "WLF00006224": "Y", "WLF00004654": "N",
        "WLF00003201": "M", "WLF00001128": "Y", "WLF00000049": "Y", "WLF00000055": "Y", "WLF00006294": "R",
        "WLF00006257": "M", "WLF00004663": "M", "WLF00000946": "Y", "WLF00003220": "M", "WLF00000087": "Y",
        "WLF00003213": "Y"},
 "c6": {"WLF00000048": "M", "WLF00006282": "Y", "WLF00000998": "Y", "WLF00006265": "M", "WLF00003240": "Y",
        "WLF00001062": "M", "WLF00006224": "Y", "WLF00003281": "N", "WLF00003213": "Y"},
}
def build():
  gold = {}
  for c, labs in draft.items():
    g = {}
    for sid, x in labs.items():
        y = x["y"] if x["y"] in ("Y", "M", "N") else "N"
        if sid in U:
            y = "U" if y != "N" else "N"
        g[sid] = FIX.get(c, {}).get(sid, y)
    gold[c] = g
  return gold
if __name__ == "__main__":
  gold = build()
  json.dump(gold, open("gold.json", "w", encoding="utf-8"), ensure_ascii=False, indent=0)
  import collections
  for c, g in gold.items():
      print(c, dict(collections.Counter(g.values())))
