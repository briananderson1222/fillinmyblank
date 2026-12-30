const stage = document.querySelector('.stage');
const prompt = document.querySelector('#prompt');
const choices = [...document.querySelectorAll('.choices button')];
const action = document.querySelector('#go');
const help = document.querySelector('#help');
const role = document.querySelector('#role');
const status = document.querySelector('[role=status]');
const rounds = [
  [
    prompt.firstChild.data.trim() + ' ',
    '.',
    ...choices.map((button) => button.lastElementChild.textContent),
  ],
  ['The tooth fairy left me ', ' and a bus ticket.', 'a tiny parade', 'an airtight alibi'],
  ['Our wedding fund went to ', '.', 'a very persuasive pigeon', 'three olives in a trench coat'],
];
let round = 0;
let pick = -1;
let crowned = false;

function label(text, symbol) {
  action.firstChild.data = text + ' ';
  action.lastElementChild.textContent = symbol;
}

function preview(index) {
  pick = index;
  const [before, after, ...answers] = rounds[round];
  const word = document.createElement('span');
  if (pick === -1) {
    word.className = 'blank';
    const name = document.createElement('span');
    name.className = 'sr';
    name.textContent = 'blank';
    word.append(name);
  } else {
    word.className = 'word';
    word.textContent = answers[pick];
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      word.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 170 });
    }
  }
  prompt.replaceChildren(before, word, '\u2060' + after);
  choices.forEach((button, i) => button.setAttribute('aria-pressed', String(i === pick)));
  help.textContent =
    pick === -1 ? 'Pick a reply to preview it.' : 'Switch replies or crown your pick.';
  if (pick === -1) label('New prompt', '↻');
  else label('Crown it', '★');
  status.textContent = prompt.textContent + ' ' + help.textContent;
}

function celebrate() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  stage.classList.add('won');
  for (let i = 0; i < 20; i++) {
    const piece = document.createElement('i');
    piece.className = 'piece';
    stage.append(piece);
    const angle = i * 2.4;
    const burst = piece.animate(
      [
        { transform: 'translate(0, 0)' },
        {
          transform: `translate(${Math.cos(angle) * 10}rem, ${Math.sin(angle) * 9 - 3}rem) rotate(390deg)`,
          opacity: 0,
        },
      ],
      { duration: 740, easing: 'ease-out' },
    );
    burst.onfinish = burst.oncancel = () => piece.remove();
  }
}

action.addEventListener('click', () => {
  if (pick !== -1 && !crowned) {
    crowned = true;
    const winner = pick === 0 ? 'Pip' : 'Dot';
    role.textContent = winner + ' wins!';
    help.textContent = 'One star! Your next blank is ready.';
    status.textContent = role.textContent + ' ' + help.textContent;
    label('Next blank', '↻');
    for (const choice of choices) choice.disabled = true;
    celebrate();
    return;
  }
  stage.classList.remove('won');
  stage.querySelectorAll('.piece').forEach((piece) => piece.remove());
  round = (round + 1) % rounds.length;
  crowned = false;
  role.textContent = 'You judge';
  choices.forEach((button, i) => {
    button.disabled = false;
    button.lastElementChild.textContent = rounds[round][i + 2];
  });
  preview(-1);
  choices[0].focus();
});

choices.forEach((button, i) => {
  button.addEventListener('click', () => preview(i));
  button.disabled = false;
});
document.querySelector('.controls').hidden = false;
