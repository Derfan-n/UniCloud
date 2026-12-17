import { memo } from 'react'

const themes = [
  ['#ff9361', '#ffdbc4', '#fc532c', /сигнал|радио|связ|электр|аудио/],
  ['#9283f0', '#e0dcff', '#9982fa', /матем|алгебр|анал[иі]з|геометр|статист|вероят/],
  ['#59b798', '#c9eee1', '#39b997', /физик|ат[оа]м|механ|хими/],
  ['#689dec', '#d0e5ff', '#5598f2', /програм|информ|алгорит|данных|код|вычисл|компьют/],
  ['#edb243', '#ffebaf', '#ffad23', /истор|архит|философ|культур|прав/],
  ['#f188a6', '#fbd5e1', '#fe7da0', /язык|литератур|english|англ|письм/],
  ['#7ea663', '#e0edb9', '#90bd50', /биол|экол|ботан|природ/],
  ['#77abcc', '#ceeaf0', '#59b8d5', /астро|косм/],
] as const
function index(name: string) {
  const i = themes.findIndex((t) => t[3].test(name.toLowerCase()))
  return i >= 0
    ? i
    : Array.from(name).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0) % themes.length
}
export const color = (name: string) => themes[index(name)][0]
const ink = '#242524',
  paper = '#fffdf2'
const series = (n: number) => Array.from({ length: n }, (_, i) => i)
function Star({ x, y, r = 1 }: { x: number; y: number; r?: number }) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${r})`}
      d="M0 -10Q1 -1 8 0Q1 1 0 10Q-1 1 -8 0Q-1 -1 0 -10Z"
      fill={ink}
      stroke="none"
    />
  )
}
function Graphic({ i, accent: a }: { i: number; accent: string }) {
  switch (i) {
    case 0:
      return (
        <>
          <circle fill={a} stroke="none" cx="197" cy="61" r="44" />
          <path d="M20 68H340M99 118V30" strokeWidth="1" strokeDasharray="3 4" />
          {series(15).map((j) => (
            <path
              key={j}
              strokeWidth="1.45"
              d={`M-12 ${78 + j * 1.1} C60 ${80 - j * 2.7} 75 ${-50 + j * 8} 136 ${68 + j} S215 ${68 - j * 5} 252 ${68 - j * 2} S294 ${120 + j * 1.3} 374 ${60 - j * 1.6}`}
            />
          ))}
          <circle cx="99" cy="28" r="4" fill={paper} />
          <Star x={143} y={29} />
          <Star x={278} y={87} r={0.75} />
        </>
      )
    case 1:
      return (
        <g>
          <path d="M79 104L271 31M103 32L246 110" strokeDasharray="3 4" strokeWidth="1.1" />
          <circle cx="114" cy="36" r="15" fill={a} stroke="none" />
          <Star x={257} y={75} />
          <Star x={89} y={80} r={0.68} />
          <g transform="translate(178 69) rotate(-23)" strokeWidth="1.22">
            {series(42).map((j) => {
              const t = ((j - 10) * Math.PI) / 21
              return (
                <ellipse
                  key={j}
                  cx={Math.sin(t) * 55}
                  cy={Math.cos(t) * 26}
                  rx={21 + 3 * Math.abs(Math.sin(t))}
                  ry="24"
                  fill={j % 3 === 0 ? a : '#c2b6ff'}
                />
              )
            })}
            {series(12).map((j) => (
              <path
                key={j}
                d={`M${-55 - Math.cos(j * 0.27) * 24} ${Math.sin(j * 0.27) * 24} a${55 + Math.cos(j * 0.27) * 24} ${26 + Math.cos(j * 0.27) * 11} 0 0 0 ${110 + Math.cos(j * 0.27) * 48} 0`}
              />
            ))}
          </g>
        </g>
      )
    case 2:
      return (
        <>
          <ellipse
            cx="176"
            cy="70"
            rx="61"
            ry="46"
            fill={a}
            opacity=".35"
            stroke="none"
            transform="rotate(-19 176 70)"
          />
          <circle cx="176" cy="70" r="22" fill={a} />
          <path d="M162 66q3-9 12-10" stroke={paper} strokeWidth="4" />
          {[0, 60, 120].map((r, j) => (
            <g key={r} transform={`translate(176 70) scale(1.2 .88) rotate(${r - 14})`}>
              <ellipse rx="67" ry="22" strokeWidth="1.7" />
              <circle cx={j === 0 ? -60 : 57} cy={j === 0 ? -10 : 11} r="5" fill={ink} />
            </g>
          ))}
          <Star x={98} y={39} />
          <Star x={258} y={94} />
          <Star x={238} y={31} r={0.6} />
        </>
      )
    case 3:
      return (
        <g>
          <ellipse cx="180" cy="118" rx="83" ry="7" stroke="none" fill={a} />
          <g transform="translate(104 15) rotate(-5 70 60)">
            <path d="M20 4H121L142 15V82L120 91H20Z" fill={a} />
            <rect x="17" y="4" width="104" height="82" rx="8" fill={paper} />
            <rect x="26" y="13" width="86" height="57" rx="8" fill={ink} />
            <path
              d="M51 31L39 41L51 51M85 31L97 41L85 51M75 26L62 56"
              stroke="#abd3ff"
              strokeWidth="4"
            />
            <path d="M96 78H108M125 27L136 31M125 32L136 36M125 37L136 41" />
            <path d="M16 87H119L133 104H0Z" fill={paper} />
            <path d="M13 99H119M20 93H111" strokeDasharray="6 4" strokeWidth="3" />
          </g>
          <Star x={93} y={67} />
          <Star x={265} y={37} />
        </g>
      )
    case 4:
      return (
        <g>
          <circle cx="211" cy="62" r="47" fill={a} stroke="none" />
          <g transform="translate(127 18) rotate(9 52 50)" fill={paper}>
            <path d="M14 28H86L92 130H8Z" />
            {series(6).map((j) => (
              <path key={j} d={`M${15 + j * 12} 126V47q4-11 8 0V126`} />
            ))}
            <rect x="10" y="23" width="80" height="13" rx="4" />
            <path d="M0 5H100V19H0Z" />
            <rect x="-6" y="0" width="112" height="8" rx="3" />
            {[0, 80].map((x) => (
              <path
                key={x}
                transform={`translate(${x} 0)`}
                d="M23 15C35 36 2 44 -2 27Q-5 12 12 12Q26 13 19 25Q12 33 7 24Q6 18 13 20"
              />
            ))}
          </g>
          <Star x={93} y={69} />
          <Star x={268} y={40} />
        </g>
      )
    case 5:
      return (
        <g>
          <g transform="rotate(12 180 66)">
            <rect x="133" y="13" width="95" height="117" rx="6" fill={a} />
            <rect x="126" y="9" width="95" height="117" rx="5" fill={paper} />
            {series(8).map((j) => (
              <path key={j} d={`M120 ${21 + j * 13}h13M146 ${25 + j * 13}h62`} />
            ))}
          </g>
          <g transform="rotate(39 206 74)">
            <path d="M197 8H216V104L206 125L197 104Z" fill={a} />
            <path d="M197 104H216L206 125Z" fill={paper} />
            <path d="M207 25V103M197 23H216M205 119H208" strokeWidth="3" />
          </g>
          <Star x={93} y={68} />
          <Star x={265} y={46} />
        </g>
      )
    case 6:
      return (
        <>
          <circle cx="159" cy="65" r="53" fill={a} stroke="none" />
          <path
            d="M158 140Q164 60 230 13M194 50Q232 57 248 21Q209 11 194 50ZM173 84Q137 72 146 25Q181 39 173 84ZM162 111Q191 65 236 77Q214 118 162 111Z"
            fill={paper}
          />
          <path d="M173 84L153 40M162 111L222 83M194 50L237 26" />
          <Star x={99} y={64} />
        </>
      )
    default:
      return (
        <>
          <circle cx="178" cy="68" r="50" fill={a} />
          <path d="M142 39Q178 55 215 36M132 50Q181 73 222 47M139 96Q184 112 218 88" />
          <path d="M127 65C26 139 279 69 227 47C344 55 -9 169 127 65Z" fill={paper} />
          <Star x={92} y={39} />
          <Star x={260} y={97} />
        </>
      )
  }
}
export const Cover = memo(function Cover({ name }: { name: string }) {
  const i = index(name)
  return (
    <div aria-hidden className="cover" style={{ backgroundColor: themes[i][1] }}>
      <svg
        viewBox="0 0 350 138"
        width="100%"
        height="100%"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        stroke={ink}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <Graphic i={i} accent={themes[i][2]} />
      </svg>
    </div>
  )
})
export function Cat() {
  return (
    <svg
      className="cat"
      aria-hidden
      viewBox="0 0 220 165"
      fill="none"
      stroke={ink}
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M23 145Q115 138 200 145Q128 154 23 145" fill={ink} />
      <path
        d="M156 136C205 138 210 103 196 89Q189 83 186 91C183 99 205 123 161 120"
        strokeWidth="5"
        fill={ink}
      />
      <path
        d="M81 116C53 109 65 46 78 21Q83 15 101 39Q118 35 135 40L154 23Q162 19 159 56C178 89 179 110 166 130L76 136Z"
        fill={ink}
      />
      <g stroke={paper} strokeWidth="2">
        <path d="M92 68q5 7 10 0M125 67q5 7 10-1M110 76q3 4 6 0" />
        <path d="M87 73L76 71M87 78L77 80M141 71L152 67M142 76L152 77" />
      </g>
      <path d="M72 71L55 64M73 77L50 78M156 65L176 56M154 72L181 69" />
      <path d="M53 128H174Q169 135 174 143H52Q40 137 53 128Z" fill={paper} />
      <path d="M173 128H51Q38 136 51 144H174M73 136H169" />
      <path
        d="M41 79Q78 77 103 98Q127 80 165 82L151 126Q124 124 102 133Q81 124 51 124Z"
        fill="#ff6842"
      />
      <path d="M103 98L102 133M49 85Q84 88 96 101M110 102Q135 88 157 88" strokeWidth="1.6" />
      <path
        d="M51 113Q37 116 38 102C40 94 58 93 62 100Q65 110 51 113ZM157 115Q141 110 146 102Q151 94 166 99Q175 109 157 115Z"
        fill={ink}
      />
      <Star x={39} y={45} r={1.3} />
      <Star x={181} y={33} r={0.85} />
      <Star x={116} y={13} r={0.6} />
    </svg>
  )
}
