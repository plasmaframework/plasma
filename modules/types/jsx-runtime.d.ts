import type {Handle, HostProps, UnsafeHTML} from './component.js'

export type ElementType = string | Function
export type ElementProps = Record<string, any>
declare const brand: unique symbol
export interface RemixElement {
  $rmx: true
  [brand]: true
  key?: any
  props: ElementProps
  type: ElementType
}
export type Renderable = RemixElement | string | number | bigint | boolean | undefined | null
export type RemixNode = Renderable | RemixNode[]

// JSX describes markup, including attribute aliases. DOM element properties
// also include layout measurements, live state and animated values that
// cannot be used as their corresponding markup attributes.
type Attr<K extends string,V=string> = {[P in K]?: V | undefined}
type Numeric = number | string
type Booleanish = boolean | 'true' | 'false'
type StyleValue = string | number | null | undefined
type Style = {[property:string]:StyleValue; cssText?:string|null} & {
  [K in keyof CSSStyleDeclaration as K extends 'cssText' ? never :
    CSSStyleDeclaration[K] extends Function ? never : K]?: StyleValue
}
type Direction = 'ltr' | 'rtl'
type Hint = 'enter'|'done'|'go'|'next'|'previous'|'search'|'send'
type AutoCapitalize = 'off'|'none'|'on'|'sentences'|'words'|'characters'
type Shared = Aria &
  Attr<'accesskey'|'accessKey'|'autocorrect'|'autoCorrect'|'class'|'className'|'exportparts'|'id'|
    'inputmode'|'inputMode'|'is'|'lang'|'nonce'|'part'|'slot'|'title'|'elementtiming'|'elementTiming'|
    'about'|'datatype'|'prefix'|'property'|'resource'|'typeof'|'vocab'|'itemid'|'itemID'|'itemprop'|
    'itemProp'|'itemref'|'itemRef'|'itemtype'|'itemType'> &
  Attr<'draggable'|'spellcheck'|'spellCheck',Booleanish> &
  Attr<'tabindex'|'tabIndex'|'results',number> &
  Attr<'autofocus'|'autoFocus'|'inert'|'disablePictureInPicture'|'itemscope'|'itemScope',boolean> &
  Attr<'autocapitalize'|'autoCapitalize',AutoCapitalize> &
  Attr<'contenteditable'|'contentEditable',Booleanish|''|'plaintext-only'|'inherit'> &
  Attr<'inlist',any> & Attr<'dir',Direction|'auto'> & Attr<'enterkeyhint',Hint> &
  Attr<'hidden',boolean|'hidden'|'until-found'> & Attr<'popover',boolean|'auto'|'hint'|'manual'> &
  Attr<'style',string|Style> & Attr<'translate','yes'|'no'>

type AriaAttr<K extends string,V=string> = Attr<`aria-${K}`,V>
type Changes = 'additions'|'removals'|'text'
type Aria =
  AriaAttr<'activedescendant'|'braillelabel'|'brailleroledescription'|'colindextext'|'controls'|
    'describedby'|'description'|'details'|'errormessage'|'flowto'|'keyshortcuts'|'label'|
    'labelledby'|'owns'|'placeholder'|'roledescription'|'rowindextext'|'valuetext'> &
  AriaAttr<'atomic'|'busy'|'disabled'|'expanded'|'grabbed'|'hidden'|'modal'|'multiline'|
    'multiselectable'|'readonly'|'required'|'selected',Booleanish> &
  AriaAttr<'colcount'|'colindex'|'colspan'|'level'|'posinset'|'rowcount'|'rowindex'|
    'rowspan'|'setsize'|'valuemax'|'valuemin'|'valuenow',number> &
  AriaAttr<'checked'|'pressed',Booleanish|'mixed'> &
  AriaAttr<'autocomplete','both'|'inline'|'list'|'none'> &
  AriaAttr<'current',Booleanish|'date'|'location'|'page'|'step'|'time'> &
  AriaAttr<'dropeffect','copy'|'execute'|'link'|'move'|'none'|'popup'> &
  AriaAttr<'haspopup',Booleanish|'dialog'|'grid'|'listbox'|'menu'|'tree'> &
  AriaAttr<'invalid',Booleanish|'grammar'|'spelling'> &
  AriaAttr<'live','assertive'|'off'|'polite'> &
  AriaAttr<'orientation','horizontal'|'vertical'> &
  AriaAttr<'relevant','all'|Changes|{[K in Changes]:`${K} ${Exclude<Changes,K>}`}[Changes]> &
  AriaAttr<'sort','ascending'|'descending'|'none'|'other'>

type DocumentRole = `doc-${'abstract'|'acknowledgments'|'afterword'|'appendix'|'backlink'|'biblioentry'|
  'bibliography'|'biblioref'|'chapter'|'colophon'|'conclusion'|'cover'|'credit'|'credits'|'dedication'|
  'endnote'|'endnotes'|'epigraph'|'epilogue'|'errata'|'example'|'footnote'|'foreword'|'glossary'|
  'glossref'|'index'|'introduction'|'noteref'|'notice'|'pagebreak'|'pagelist'|'part'|'preface'|
  'prologue'|'pullquote'|'qna'|'subtitle'|'tip'|'toc'}`
type AriaRole = DocumentRole |
  'alert'|'alertdialog'|'application'|'article'|'banner'|'blockquote'|'button'|'caption'|'cell'|'checkbox'|
  'code'|'columnheader'|'combobox'|'command'|'complementary'|'composite'|'contentinfo'|'definition'|
  'deletion'|'dialog'|'directory'|'document'|'emphasis'|'feed'|'figure'|'form'|'grid'|'gridcell'|'group'|
  'heading'|'img'|'input'|'insertion'|'landmark'|'link'|'list'|'listbox'|'listitem'|'log'|'main'|'marquee'|
  'math'|'menu'|'menubar'|'menuitem'|'menuitemcheckbox'|'menuitemradio'|'meter'|'navigation'|'none presentation'|
  'none'|'note'|'option'|'paragraph'|'presentation'|'progressbar'|'radio'|'radiogroup'|'range'|'region'|
  'roletype'|'row'|'rowgroup'|'rowheader'|'scrollbar'|'search'|'searchbox'|'section'|'sectionhead'|'select'|
  'separator'|'slider'|'spinbutton'|'status'|'strong'|'structure'|'subscript'|'superscript'|'switch'|'tab'|
  'table'|'tablist'|'tabpanel'|'term'|'textbox'|'time'|'timer'|'toolbar'|'tooltip'|'tree'|'treegrid'|'treeitem'|
  'widget'|'window'
type Role<R extends AriaRole=AriaRole> = Attr<'role',R>
type Decorative = 'none'|'presentation'
type Embedded = 'application'|'document'|'img'
type ListRole = Decorative|'group'|'list'|'listbox'|'menu'|'menubar'|'radiogroup'|'tablist'|'toolbar'|'tree'
type ButtonRole = 'button'|'checkbox'|'combobox'|'gridcell'|'link'|'menuitem'|'menuitemcheckbox'|
  'menuitemradio'|'option'|'radio'|'separator'|'slider'|'switch'|'tab'|'treeitem'
type RoleByTag = {
  article: Decorative|'application'|'article'|'document'|'feed'|'main'|'region'
  aside: Decorative|'complementary'|'doc-dedication'|'doc-example'|'doc-footnote'|'doc-glossary'|
    'doc-pullquote'|'doc-tip'|'feed'|'note'|'region'|'search'
  audio: 'application'
  br: Decorative
  button: ButtonRole
  datalist: 'listbox'
  details: 'group'
  dialog: 'alertdialog'|'dialog'
  dl: Decorative|'group'|'list'
  dt: 'listitem'
  embed: Decorative|Embedded
  fieldset: Decorative|'group'|'radiogroup'
  figcaption: Decorative|'group'
  footer: Decorative|'contentinfo'|'doc-footnote'|'group'
  form: Decorative|'form'|'search'
  header: Decorative|'banner'|'group'
  hr: Decorative|'separator'|'doc-pagebreak'
  html: 'document'
  iframe: Decorative|Embedded
  main: 'main'
  meter: 'meter'
  nav: Decorative|'menu'|'menubar'|'navigation'|'tablist'
  object: Embedded
  ol: ListRole
  optgroup: 'group'
  option: 'option'
  progress: 'progressbar'
  search: Decorative|'form'|'group'|'region'|'search'
  textarea: 'textbox'
  u: ListRole
  video: 'application'
  wbr: Decorative
}
type NoRole = 'base'|'col'|'colgroup'|'dd'|'head'|'label'|'legend'|'link'|'map'|'meta'|'noscript'|
  'param'|'picture'|'script'|'slot'|'source'|'style'|'template'|'title'|'track'
type TagRole<K> =
  K extends NoRole ? {role?:never} :
  K extends 'caption' ? {role?:'caption'} :
  K extends 'menu' ? {role:ListRole} :
  K extends `h${1|2|3|4|5|6}` ? Role<Decorative|'doc-subtitle'|'heading'|'tab'> :
  K extends keyof RoleByTag ? Role<RoleByTag[K]> : Role

// The accessible role of a control depends on the rest of the markup.
// Retain the individual unions so JSX and Props<T> narrow them together.
type InputKind<T extends string> = {[K in T]:{type:K}}[T]
type InputRole =
  | (InputKind<'button'|'reset'|'submit'> & Role<ButtonRole>)
  | ({type:'checkbox'} & Role<'checkbox'|'button'|'menuitemcheckbox'|'option'|'switch'>)
  | ({type:'image'} & Role<Exclude<ButtonRole,'combobox'|'radio'>>)
  | ({type:'number'} & Role<'spinbutton'>)
  | ({type:'radio'} & Role<'radio'|'menuitemradio'>)
  | ({type:'range'} & Role<'slider'>)
  | ({type:'search',list?:never} & Role<'searchbox'>)
  | (InputKind<'email'|'tel'|'url'> & {list?:never} & Role<'textbox'>)
  | ({type?:'text',list?:never} & Role<'textbox'|'combobox'|'searchbox'|'spinbutton'>)
  | ({type?:'text'|'search'|'tel'|'url'|'email',list:string|undefined} & Role<'combobox'>)
  | {type:'color'|'date'|'datetime-local'|'file'|'hidden'|'month'|'password'|'time'|'week',role?:never}
type SelectRole =
  | ({multiple?:never,size?:0|1} & Role<'combobox'|'menu'>)
  | (Attr<'multiple',boolean> & Role<'listbox'>)
type AnchorRole =
  | ({href:string} & Role<Exclude<ButtonRole,'combobox'|'gridcell'|'separator'|'slider'>|
      'doc-backlink'|'doc-biblioref'|'doc-glossref'|'doc-noteref'>)
  | ({href?:never} & Role)
type AreaRole = ({href:string} & Role<'link'>) | ({href?:never} & Role<'button'|'link'>)
type ImageName = 'aria-label'|'aria-labelledby'|'alt'|'title'
type ImageRole =
  | ({[K in ImageName]: Record<K,string>}[ImageName] &
    Role<Exclude<ButtonRole,'combobox'|'gridcell'>|'img'|'doc-cover'|'meter'|'progressbar'|'scrollbar'>)
  | ({[K in ImageName]?:never} & Role<Decorative|'img'>)

type Dimensions = Attr<'width'|'height',Numeric>
type Referrer = Attr<'referrerpolicy'|'referrerPolicy',ReferrerPolicy>
type Cors = {crossorigin?:'anonymous'|'use-credentials';crossOrigin?:'anonymous'|'use-credentials'}
type Priority = Attr<'fetchpriority'|'fetchPriority','auto'|'high'|'low'>
type Loading = Attr<'loading','eager'|'lazy'>
type Target = Attr<'target','_blank'|'_parent'|'_self'|'_top'|(string & {})>
type Navigation = Attr<'data-rmx-target'|'data-rmx-src'> &
  Attr<'data-rmx-reset-scroll'|'data-rmx-reset-focus','after-transition'|'false'|'manual'|'true'> &
  Attr<'data-rmx-document',''|boolean> & Attr<'data-rmx-history','push'|'replace'>
type Hyperlink = Attr<'hreflang'|'hrefLang'|'media'|'rel'> & Attr<'download',any> & Referrer & Target
type Control = Attr<'form'|'name'> & Attr<'disabled',boolean>
type Submit = Control & Attr<'formaction'|'formAction'|'formenctype'|'formEncType'|'formmethod'|
  'formMethod'|'formtarget'|'formTarget'> & Attr<'formnovalidate'|'formNoValidate',boolean>
type Autocomplete = Attr<'autocomplete'|'autoComplete'>
type Editable = Control & Autocomplete & Attr<'placeholder'> & Attr<'readOnly'|'required',boolean> &
  Attr<'maxlength'|'maxLength'|'minlength'|'minLength',number> & Attr<'defaultValue'|'value',Numeric>
type Media = Cors & Attr<'autoplay'|'autoPlay'|'controls'|'defaultMuted'|'disableremoteplayback'|
  'disableRemotePlayback'|'loop'|'muted'|'preservesPitch',boolean> &
  Attr<'controlslist'|'controlsList'|'mediaGroup'|'src'> &
  Attr<'currentTime'|'defaultPlaybackRate'|'playbackRate',number> &
  Attr<'preload','auto'|'metadata'|'none'> & Attr<'volume',Numeric> &
  {srcObject?:Blob|File|MediaSource|MediaStream|null}
type Cell = Attr<'colspan'|'colSpan'|'rowspan'|'rowSpan',number> & Attr<'headers'|'scope'|'abbr'> &
  Attr<'align','center'|'char'|'justify'|'left'|'right'>
type HTMLAttributes = {
  a: Hyperlink & Navigation & Attr<'ping'|'type'> & Attr<'data-rmx-prefetch','intent'|'viewport'>
  area: Hyperlink & Attr<'alt'|'coords'|'shape'>
  audio: Media
  base: Attr<'href'> & Target
  blockquote: Attr<'cite'>
  button: Submit & Attr<'command'|'commandfor'|'commandFor'|'popovertarget'|'popoverTarget'> &
    Attr<'popovertargetaction'|'popoverTargetAction','hide'|'show'|'toggle'> &
    Attr<'type','button'|'reset'|'submit'> & Attr<'value',Numeric>
  canvas: Dimensions
  col: Attr<'span',number> & Attr<'width',Numeric>
  colgroup: Attr<'span',number>
  data: Attr<'value',Numeric>
  del: Attr<'cite'|'datetime'|'dateTime'>
  details: Attr<'name'> & Attr<'open',boolean>
  dialog: Attr<'closedby'|'closedBy','any'|'closerequest'|'none'> & Attr<'open',boolean>
  embed: Dimensions & Attr<'src'|'type'>
  fieldset: Control
  form: Navigation & Autocomplete & Attr<'accept-charset'|'acceptCharset'|'action'|'enctype'|'encType'|
    'method'|'name'|'rel'|'target'> & Attr<'novalidate'|'noValidate',boolean>
  iframe: Dimensions & Loading & Referrer & Attr<'allow'|'name'|'sandbox'|'scrolling'|'src'> &
    Attr<'frameborder'|'frameBorder',Numeric> & Attr<'allowFullScreen'|'allowTransparency'|'seamless',boolean> &
    Attr<'marginHeight'|'marginWidth',number> & Attr<'srcdoc'|'srcDoc',UnsafeHTML>
  img: Dimensions & Loading & Referrer & Cors & Priority & Attr<'sizes'|'src'|'srcset'|'srcSet'|'usemap'|'useMap'> &
    Attr<'decoding','async'|'auto'|'sync'>
  input: Dimensions & Editable & Submit & Attr<'alt'|'src'|'accept'|'pattern'> &
    Attr<'checked'|'defaultChecked'|'indeterminate'|'multiple'|'readonly',boolean> &
    Attr<'step'|'max'|'min',Numeric> & Attr<'size',number> & Attr<'capture','environment'|'user'> &
    Attr<'enterKeyHint',Hint>
  ins: Attr<'cite'|'datetime'|'dateTime'>
  keygen: Control & Attr<'challenge'|'keyType'|'keyParams'>
  label: Attr<'for'|'form'|'htmlFor'>
  li: Attr<'value',Numeric>
  link: Cors & Priority & Referrer &
    Attr<'as'|'href'|'hreflang'|'hrefLang'|'integrity'|'media'|'imageSrcSet'|'rel'|'sizes'|'type'|'charset'|'charSet'>
  map: Attr<'name'>
  marquee: Dimensions & Attr<'hspace'|'loop'|'scrollAmount'|'scrollDelay'|'vspace',Numeric> &
    Attr<'behavior','alternate'|'scroll'|'slide'> & Attr<'bgColor'> &
    Attr<'direction','down'|'left'|'right'|'up'> & Attr<'trueSpeed',boolean>
  menu: Attr<'type'>
  meta: Attr<'charset'|'charSet'|'content'|'http-equiv'|'httpEquiv'|'name'|'media'>
  meter: Attr<'high'|'low'|'optimum',number> & Attr<'max'|'min'|'value',Numeric> & Attr<'form'>
  object: Dimensions & Attr<'classID'|'data'|'form'|'name'|'type'|'usemap'|'useMap'|'wmode'>
  ol: Attr<'reversed',boolean> & Attr<'start',number> & Attr<'type','1'|'A'|'I'|'a'|'i'>
  optgroup: Attr<'disabled',boolean> & Attr<'label'>
  option: Attr<'disabled'|'selected',boolean> & Attr<'label'> & Attr<'value',Numeric>
  output: Attr<'for'|'form'|'htmlFor'|'name'>
  param: Attr<'name'> & Attr<'value',Numeric>
  progress: Attr<'max'|'value',Numeric>
  q: Attr<'cite'>
  script: Cors & Referrer & Attr<'charset'|'charSet'|'integrity'|'src'|'type'> &
    Attr<'async'|'defer'|'nomodule'|'noModule',boolean>
  select: Control & Autocomplete & Attr<'required',boolean> & Attr<'size',number> &
    Attr<'defaultValue'|'value',Numeric|readonly Numeric[]>
  slot: Attr<'name'>
  source: Dimensions & Attr<'media'|'sizes'|'src'|'srcset'|'srcSet'|'type'>
  style: Attr<'media'|'type'> & Attr<'scoped',boolean>
  table: Attr<'cellPadding'|'cellSpacing'|'summary'> & Attr<'width',Numeric>
  td: Cell & Dimensions & Attr<'valign','baseline'|'bottom'|'middle'|'top'>
  textarea: Editable & Attr<'dirName'|'wrap'> & Attr<'cols'|'rows',number> & {children?:never;innerHTML?:never}
  th: Cell
  time: Attr<'datetime'|'dateTime'>
  track: Media & Attr<'default',boolean> & Attr<'kind'|'label'|'srclang'|'srcLang'>
  video: Media & Dimensions & Attr<'playsinline'|'playsInline',boolean> & Attr<'poster'>
}

type HTMLTag = 'a'|'abbr'|'address'|'area'|'article'|'aside'|'audio'|'b'|'base'|'bdi'|'bdo'|'big'|
  'blockquote'|'body'|'br'|'button'|'canvas'|'caption'|'cite'|'code'|'col'|'colgroup'|'data'|'datalist'|
  'dd'|'del'|'details'|'dfn'|'dialog'|'div'|'dl'|'dt'|'em'|'embed'|'fieldset'|'figcaption'|'figure'|
  'footer'|'form'|'h1'|'h2'|'h3'|'h4'|'h5'|'h6'|'head'|'header'|'hgroup'|'hr'|'html'|'i'|'iframe'|'img'|
  'input'|'ins'|'kbd'|'keygen'|'label'|'legend'|'li'|'link'|'main'|'map'|'mark'|'marquee'|'menu'|'menuitem'|
  'meta'|'meter'|'nav'|'noscript'|'object'|'ol'|'optgroup'|'option'|'output'|'p'|'param'|'picture'|'pre'|
  'progress'|'q'|'rp'|'rt'|'ruby'|'s'|'samp'|'script'|'search'|'section'|'select'|'slot'|'small'|'source'|
  'span'|'strong'|'style'|'sub'|'summary'|'sup'|'table'|'tbody'|'td'|'template'|'textarea'|'tfoot'|'th'|
  'thead'|'time'|'title'|'tr'|'track'|'u'|'ul'|'var'|'video'|'wbr'
type HTMLNode<K> =
  K extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[K] :
  K extends 'marquee' ? HTMLMarqueeElement :
  K extends 'param' ? HTMLParamElement :
  K extends 'keygen'|'menuitem' ? HTMLUnknownElement : HTMLElement
type Accessible<K> =
  K extends 'img' ? Omit<Shared,ImageName> & ImageRole :
  Shared & (K extends 'input' ? InputRole : K extends 'select' ? SelectRole :
    K extends 'a' ? AnchorRole : K extends 'area' ? AreaRole : TagRole<K>)
type HTMLHosts = {[K in HTMLTag]: HostProps<HTMLNode<K>> & Accessible<K> &
  (K extends keyof HTMLAttributes ? HTMLAttributes[K] : {})}

// SVG lengths and animation values are expressed in markup units. Use the
// SVG element type only for mixins and event targets, keeping aliases such
// as stroke-width and xlink:href available to typed props objects as well.
type SVGTag = 'animate'|'animateMotion'|'animateTransform'|'circle'|'clipPath'|'defs'|'desc'|'ellipse'|
  'feBlend'|'feColorMatrix'|'feComponentTransfer'|'feComposite'|'feConvolveMatrix'|'feDiffuseLighting'|
  'feDisplacementMap'|'feDistantLight'|'feDropShadow'|'feFlood'|'feFuncA'|'feFuncB'|'feFuncG'|'feFuncR'|
  'feGaussianBlur'|'feImage'|'feMerge'|'feMergeNode'|'feMorphology'|'feOffset'|'fePointLight'|
  'feSpecularLighting'|'feSpotLight'|'feTile'|'feTurbulence'|'filter'|'foreignObject'|'g'|'image'|'line'|
  'linearGradient'|'marker'|'mask'|'metadata'|'mpath'|'path'|'pattern'|'polygon'|'polyline'|'radialGradient'|
  'rect'|'set'|'stop'|'svg'|'switch'|'symbol'|'text'|'textPath'|'tspan'|'use'|'view'
type SVGNumber =
  'accentHeight'|'alphabetic'|'amplitude'|'ascent'|'azimuth'|'baseFrequency'|'baselineShift'|'baseline-shift'|
  'baseProfile'|'bbox'|'begin'|'bias'|'by'|'calcMode'|'capHeight'|'cap-height'|'clip'|'clipPathUnits'|
  'clipRule'|'clip-rule'|'colorInterpolation'|'color-interpolation'|'colorProfile'|'color-profile'|
  'colorRendering'|'color-rendering'|'contentScriptType'|'content-script-type'|'contentStyleType'|
  'content-style-type'|'cursor'|'cx'|'cy'|'decelerate'|'descent'|'diffuseConstant'|'direction'|'display'|
  'divisor'|'dominantBaseline'|'dominant-baseline'|'dur'|'dx'|'dy'|'edgeMode'|'elevation'|'enableBackground'|
  'enable-background'|'end'|'exponent'|'fillOpacity'|'fill-opacity'|'filterRes'|'filterUnits'|'floodColor'|
  'flood-color'|'floodOpacity'|'flood-opacity'|'fontSize'|'font-size'|'fontSizeAdjust'|'font-size-adjust'|
  'fontStretch'|'font-stretch'|'fontStyle'|'font-style'|'fontVariant'|'font-variant'|'fontWeight'|'font-weight'|
  'format'|'from'|'fx'|'fy'|'g1'|'g2'|'glyphName'|'glyph-name'|'glyphOrientationHorizontal'|
  'glyph-orientation-horizontal'|'glyphOrientationVertical'|'glyph-orientation-vertical'|'glyphRef'|'hanging'|
  'height'|'horizAdvX'|'horiz-adv-x'|'horizOriginX'|'horiz-origin-x'|'ideographic'|'imageRendering'|
  'image-rendering'|'in2'|'intercept'|'k1'|'k2'|'k3'|'k4'|'k'|'kernelMatrix'|'kernelUnitLength'|'kerning'|
  'keyPoints'|'keySplines'|'keyTimes'|'lengthAdjust'|'letterSpacing'|'letter-spacing'|'lightingColor'|
  'lighting-color'|'limitingConeAngle'|'local'|'markerHeight'|'markerUnits'|'markerWidth'|'maskContentUnits'|
  'maskUnits'|'mathematical'|'mode'|'numOctaves'|'offset'|'opacity'|'operator'|'order'|'orient'|'orientation'|
  'origin'|'overflow'|'overlinePosition'|'overline-position'|'overlineThickness'|'overline-thickness'|
  'paintOrder'|'paint-order'|'panose1'|'panose-1'|'pathLength'|'patternTransform'|'pointerEvents'|'pointer-events'|
  'pointsAtX'|'pointsAtY'|'pointsAtZ'|'primitiveUnits'|'r'|'radius'|'refX'|'refY'|'renderingIntent'|
  'rendering-intent'|'repeatCount'|'repeat-count'|'repeatDur'|'repeat-dur'|'requiredExtensions'|'requiredFeatures'|
  'restart'|'rotate'|'rx'|'ry'|'scale'|'seed'|'shapeRendering'|'shape-rendering'|'slope'|'spacing'|
  'specularConstant'|'specularExponent'|'speed'|'startOffset'|'stdDeviation'|'stemh'|'stemv'|'stitchTiles'|
  'stopOpacity'|'stop-opacity'|'strikethroughPosition'|'strikethrough-position'|'strikethroughThickness'|
  'strikethrough-thickness'|'string'|'strokeDasharray'|'stroke-dasharray'|'strokeDashoffset'|'stroke-dashoffset'|
  'strokeMiterlimit'|'stroke-miterlimit'|'strokeOpacity'|'stroke-opacity'|'strokeWidth'|'stroke-width'|
  'surfaceScale'|'systemLanguage'|'tableValues'|'targetX'|'targetY'|'textDecoration'|'text-decoration'|
  'textLength'|'textRendering'|'text-rendering'|'to'|'u1'|'u2'|'underlinePosition'|'underline-position'|
  'underlineThickness'|'underline-thickness'|'unicode'|'unicodeBidi'|'unicode-bidi'|'unicodeRange'|'unicode-range'|
  'unitsPerEm'|'units-per-em'|'vAlphabetic'|'v-alphabetic'|'vectorEffect'|'vector-effect'|'vertAdvY'|
  'vert-adv-y'|'vertOriginX'|'vert-origin-x'|'vertOriginY'|'vert-origin-y'|'vHanging'|'v-hanging'|'vIdeographic'|
  'v-ideographic'|'viewTarget'|'visibility'|'vMathematical'|'v-mathematical'|'width'|'wordSpacing'|'word-spacing'|
  'writingMode'|'writing-mode'|'x1'|'x2'|'x'|'xHeight'|'x-height'|'y1'|'y2'|'y'|'z'
type SVGString =
  'attributeName'|'attributeType'|'clipPath'|'clip-path'|'d'|'fill'|'filter'|'fontFamily'|'font-family'|
  'gradientTransform'|'gradientUnits'|'href'|'hreflang'|'hrefLang'|'in'|'markerEnd'|'marker-end'|
  'markerMid'|'marker-mid'|'markerStart'|'marker-start'|'mask'|'patternContentUnits'|'patternUnits'|
  'points'|'preserveAspectRatio'|'result'|'spreadMethod'|'stopColor'|'stop-color'|'stroke'|'textAnchor'|
  'text-anchor'|'transform'|'transformOrigin'|'transform-origin'|'type'|'values'|'version'|'viewBox'|
  'xChannelSelector'|'xlinkActuate'|'xlink:actuate'|'xlinkArcrole'|'xlink:arcrole'|'xlinkHref'|'xlink:href'|
  'xlinkRole'|'xlink:role'|'xlinkShow'|'xlink:show'|'xlinkTitle'|'xlink:title'|'xlinkType'|'xlink:type'|
  'xmlBase'|'xml:base'|'xmlLang'|'xml:lang'|'xmlns'|'xmlnsXlink'|'xmlSpace'|'xml:space'|'yChannelSelector'|'zoomAndPan'
type SVGAttributes = Attr<SVGNumber,Numeric> & Attr<SVGString> &
  Attr<'autoReverse'|'externalResourcesRequired'|'focusable'|'preserveAlpha',Booleanish> &
  Attr<'alignmentBaseline'|'alignment-baseline','auto'|'baseline'|'before-edge'|'text-before-edge'|'middle'|
    'central'|'after-edge'|'text-after-edge'|'ideographic'|'alphabetic'|'hanging'|'mathematical'|'inherit'> &
  Attr<'allowReorder'|'allow-reorder','yes'|'no'> &
  Attr<'arabicForm'|'arabic-form','initial'|'isolated'|'medial'|'terminal'> &
  Attr<'colorInterpolationFilters'|'color-interpolation-filters','auto'|'inherit'|'linearRGB'|'sRGB'> &
  Attr<'fillRule'|'fill-rule','evenodd'|'inherit'|'nonzero'> &
  Attr<'strokeLinecap'|'stroke-linecap','butt'|'inherit'|'round'|'square'> &
  Attr<'strokeLinejoin'|'stroke-linejoin','bevel'|'inherit'|'miter'|'round'> &
  Attr<'accumulate','none'|'sum'> & Attr<'additive','replace'|'sum'>
type SVGHosts = {[K in SVGTag]: HostProps<SVGElementTagNameMap[K]> & Shared & Role & SVGAttributes}

type MathTag = 'annotation'|'annotation-xml'|'maction'|'math'|'menclose'|'merror'|'mfenced'|'mfrac'|'mi'|
  'mmultiscripts'|'mn'|'mo'|'mover'|'mpadded'|'mphantom'|'mprescripts'|'mroot'|'mrow'|'ms'|'mspace'|
  'msqrt'|'mstyle'|'msub'|'msubsup'|'msup'|'mtable'|'mtd'|'mtext'|'mtr'|'munder'|'munderover'|'semantics'
type MathAlign = 'center'|'left'|'right'
type MathRow = Attr<'columnalign',MathAlign> & Attr<'rowalign','axis'|'baseline'|'bottom'|'center'|'top'>
type MathBox = Attr<'depth'|'height'|'width'>
type MathAttributes = {
  annotation: Attr<'encoding'|'src'>
  'annotation-xml': Attr<'encoding'|'src'>
  maction: Attr<'actiontype','statusline'|'toggle'> & Attr<'selection'>
  math: Attr<'display','block'|'inline'>
  menclose: Attr<'notation'>
  mfenced: Attr<'close'|'open'|'separators'>
  mfrac: Attr<'denomalign'|'numalign',MathAlign> & Attr<'linethickness'>
  mi: Attr<'mathvariant','bold'|'bold-fraktur'|'bold-italic'|'bold-sans-serif'|'bold-script'|'double-struck'|
    'fraktur'|'initial'|'italic'|'looped'|'monospace'|'normal'|'sans-serif'|'sans-serif-bold-italic'|
    'sans-serif-italic'|'script'|'stretched'|'tailed'>
  mmultiscripts: Attr<'subscriptshift'|'superscriptshift'>
  mo: Attr<'accent'|'fence'|'largeop'|'movablelimits'|'separator'|'stretchy'|'symmetric',boolean> &
    Attr<'lspace'|'maxsize'|'minsize'|'rspace'>
  mover: Attr<'accent',boolean>
  mpadded: MathBox & Attr<'lspace'|'voffset'>
  ms: Attr<'lquote'|'rquote'>
  mspace: MathBox
  mstyle: Attr<'background'|'color'|'fontsize'|'fontstyle'|'fontweight'|'scriptminsize'|'scriptsizemultiplier'>
  msub: Attr<'subscriptshift'>
  msubsup: Attr<'subscriptshift'|'superscriptshift'>
  msup: Attr<'superscriptshift'>
  mtable: MathRow & Attr<'align','axis'|'baseline'|'bottom'|'center'|'top'> &
    Attr<'columnlines'|'frame'|'rowlines','dashed'|'none'|'solid'> &
    Attr<'columnspacing'|'framespacing'|'rowspacing'|'width'>
  mtd: MathRow & Attr<'columnspan'|'rowspan',number>
  mtr: MathRow
  munder: Attr<'accentunder',boolean>
  munderover: Attr<'accentunder',boolean>
}
type MathHosts = {[K in MathTag]: HostProps<MathMLElement> & Shared & Role & Attr<'dir',Direction> &
  Attr<'href'|'mathbackground'|'mathcolor'|'mathsize'|'scriptlevel'> & Attr<'displaystyle',boolean> &
  (K extends keyof MathAttributes ? MathAttributes[K] : {})}

type Falsy = false | 0 | 0n | '' | null | undefined
type Leaf<T> = T extends readonly (infer Item)[] ? Leaf<Item> : Exclude<T,Falsy>
type MixTree<T, Depth extends 0[] = [0,0,0,0,0]> = T | Falsy |
  (Depth extends [0,...infer Rest extends 0[]] ? readonly MixTree<T,Rest>[] : never)
type AcceptMix<P> = P extends {mix?: infer M} ? Omit<P,'mix'> & {mix?: MixTree<Leaf<M>>} : P
type Normalized<P> = P extends {mix?: infer M} ? Omit<P,'mix'> & {mix?: Leaf<M>[]} : P
export type Props<K extends keyof JSX.IntrinsicElements> = Normalized<JSX.IntrinsicElements[K]>

type Setup = (handle: Handle<any,any>) => () => RemixNode
type Patch = ((handle: Pick<Handle,'update'>, setup: unknown) => (props: any) => RemixElement) &
  {__rmxMixinElementType: string}
type PublicProps<C,P> = C extends Patch ? AcceptMix<Parameters<ReturnType<C>>[0]> :
  C extends () => () => RemixNode ? Record<string,never> :
  P extends {props: infer Input} ? AcceptMix<Input> :
  C extends (handle:Handle<infer Input,any>)=>()=>RemixNode ? AcceptMix<Input> : AcceptMix<P>
export namespace JSX {
  type Element = RemixElement
  type ElementType = keyof IntrinsicElements | Setup | Patch
  interface IntrinsicElements extends globalThis.JSX.IntrinsicElements {}
  interface IntrinsicAttributes extends globalThis.JSX.IntrinsicAttributes {}
  interface ElementChildrenAttribute {children: unknown}
  interface ElementAttributesProperty {props: unknown}
  type LibraryManagedAttributes<C,P> = PublicProps<C,P>
}
declare global {
  namespace JSX {
    type Element = RemixElement
    type ElementType = keyof IntrinsicElements | Setup | Patch
    interface IntrinsicHTMLElements extends HTMLHosts {}
    interface IntrinsicSVGElements extends SVGHosts {}
    interface IntrinsicMathMLElements extends MathHosts {}
    interface IntrinsicElements extends IntrinsicHTMLElements, IntrinsicSVGElements, IntrinsicMathMLElements {}
    interface IntrinsicAttributes {key?: RemixElement['key']}
    interface ElementChildrenAttribute {children: unknown}
    interface ElementAttributesProperty {props: unknown}
    type LibraryManagedAttributes<C,P> = PublicProps<C,P>
  }
}
export function jsx(type: ElementType, props: ElementProps, key?: any): RemixElement
export { jsx as jsxs, jsx as jsxDEV }
export function Fragment(handle: Handle<{children?: RemixNode}>): () => RemixNode

export {}
