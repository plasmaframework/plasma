import {array, number, string} from 'plasma/data-schema'
import {min, minLength} from 'plasma/data-schema/checks'
import {fields} from 'plasma/data-schema/form-data'
import * as form from 'plasma/data-schema/experimental/form'

const label = string().pipe(minLength(2))
const edition = form.object({
  title: form.text(label),
  year: form.number(number().pipe(min(1900))),
  genres: fields(array(label), {name:'genre'}),
  published: form.checkbox()
})

export function readEdition(data) {
  return form.parseSafe(edition, data, {locale:'en-AU'})
}
