# Human body model — credits & licence notes

**File:** `human_body.glb` (used by the 3D Body Map on the OUR CLINIC and INCIDENT TRACKER pages)

**Original asset:** male avatar by AvatarSDK / Metaperson (photo-scanned face, skin, clothing and
normal-map textures), found through a web search and hosted in the open-source TalkingHead project:
https://github.com/met4citizen/TalkingHead/blob/main/avatars/avatarsdk.glb

**Changes made for this dashboard:** re-posed from T-pose to A-pose, skeleton and facial morph
targets removed (12 MB -> 3.3 MB), scaled to 1.82 m with feet on the floor, brand logo removed
from the shirt texture. No part of the body was modelled by hand.

**Licence:** not confirmed. Before using the dashboard commercially, check the AvatarSDK / Metaperson
terms (and the TalkingHead repository notice). If they do not allow it, replace `human_body.glb` with
a free avatar you generate yourself (Avaturn, Ready Player Me, MakeHuman) and adjust the region
anchors in `bodymap-model.json`.

**Third-party code:** three.js r128, OrbitControls and GLTFLoader (MIT) in `vendor/`.

---

# Bones and muscles — credits & licence

**Files:** `body_skeleton.glb`, `body_muscles.glb` (the Muscles, Skeleton and X-ray views of the 3D Body Map)

**Source:** "Z-Anatomy - The libre 3D atlas of anatomy", licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
(https://github.com/Z-Anatomy/Models-of-human-anatomy), based on "BodyParts3D, (c) The Database Center
for Life Science", licensed under CC Attribution 4.0 International
(https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html). Taken from the converted copy in the npm
package `@authorod/svitylo-3d-anatomy-data` (release 1.2.0, Svitylo 3D Anatomy Atlas), CC BY-SA 4.0.

**Changes made for this dashboard:** 215 bone parts and 123 muscle groups selected; every bone and
muscle moved, turned and scaled into the pose of `human_body.glb` (head, spine, arms, each finger, legs
and feet); meshes simplified; the side belly muscles opened in front of the rectus abdominis; small
parts joined; parts renamed in plain English.

**Licence of these two files:** CC BY-SA 4.0. Anyone who passes on a changed version of them must keep
this credit and the same licence. This applies to these two model files, not to the dashboard code.

---

# Inner organs — credits & licence

**File:** `body_organs.glb` (brain, eyes, airways, lungs, heart, digestive organs, kidneys and bladder in the X-ray view)

**Source:** the same Z-Anatomy / BodyParts3D atlas and converted copy as above (CC BY-SA 4.0), which itself includes:

- Kidneys and ureters: Human Reference Atlas 3D reference organs, kidney v1.3 and ureter v1.2 (Browne K.,
  Schlehlein H.), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Brain surface: "Brain for Blender" by Anderson M. Winkler, CC BY-SA

**Changes made for this dashboard:** organs selected, moved and scaled into the pose of `human_body.glb`,
simplified, small parts joined and renamed in plain English.

**Licence of this file:** CC BY-SA 4.0, on the same terms as the bones and muscles above.
