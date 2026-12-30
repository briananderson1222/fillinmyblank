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
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
reduce.addEventListener('change', () => {
  if (reduce.matches) settle();
});
function settle() {
  stage.getAnimations({ subtree: true }).forEach((a) => a.cancel());
}
let round = 0;
let pick = -1;
const blank = prompt.firstElementChild;

function label(text, symbol) {
  action.firstChild.data = text + ' ';
  action.lastElementChild.textContent = symbol;
}

function preview(index) {
  pick = index;
  const [before, after, ...answers] = rounds[round];
  const word = blank.cloneNode(true);
  stage.querySelector('.flight')?.remove();
  if (pick !== -1) {
    word.className = 'word';
    word.textContent = answers[pick];
  }
  prompt.replaceChildren(before, word, '\u2060' + after);
  if (pick !== -1 && !reduce.matches) {
    const flight = word.cloneNode(true);
    flight.className = 'flight';
    flight.setAttribute('aria-hidden', 'true');
    const from = choices[pick];
    prompt.after(flight);
    fly(flight, from.offsetLeft, from.offsetTop, word.offsetLeft, word.offsetTop, 280);
  }
  choices.forEach((button, i) => button.setAttribute('aria-pressed', String(i === pick)));
  help.textContent =
    pick === -1 ? 'Tap a card to try it out.' : 'Switch replies or crown your pick.';
  if (pick === -1) label('New prompt', '↻');
  else label('Crown it', '★');
  status.textContent = prompt.textContent + ' ' + help.textContent;
}

function fly(el, x, y, endX, endY, duration) {
  const animation = el.animate(
    [
      { transform: `translate(${x}px,${y}px)` },
      { transform: `translate(${endX}px,${endY}px) scale(.5)`, opacity: 0 },
    ],
    { duration, easing: 'ease-out' },
  );
  animation.onfinish = animation.oncancel = () => el.remove();
}

function celebrate() {
  if (reduce.matches) return;
  stage.classList.add('won');
  for (let i = 0; i < 20; i++) {
    const piece = document.createElement('i');
    piece.className = 'piece';
    stage.append(piece);
    const angle = i * 2.4;
    fly(piece, 0, 0, Math.cos(angle) * 150, Math.sin(angle) * 140 - 48, 740);
  }
}

action.addEventListener('click', () => {
  if (pick !== -1 && !choices[pick].disabled) {
    role.textContent = ['Pip', 'Dot'][pick] + ' wins!';
    help.textContent = 'One star! Your next blank is ready.';
    status.textContent = role.textContent + ' ' + help.textContent;
    label('Next blank', '↻');
    for (const choice of choices) choice.disabled = true;
    celebrate();
    return;
  }
  stage.classList.remove('won');
  settle();
  round = (round + 1) % rounds.length;
  role.textContent = 'You judge';
  preview(-1);
  deal();
  choices[0].focus();
});

function deal() {
  choices.forEach((button, i) => {
    button.disabled = false;
    button.lastElementChild.textContent = rounds[round][i + 2];
    if (!reduce.matches)
      button.animate([{ transform: 'translate(12%, 30%) rotate(5deg)', opacity: 0.3 }, {}], {
        duration: 320,
        delay: i * 60,
        easing: 'cubic-bezier(.2,.8,.3,1.3)',
        fill: 'backwards',
      });
  });
}

choices.forEach((button, i) => button.addEventListener('click', () => preview(i)));
document.querySelector('.controls').hidden = false;
deal();
