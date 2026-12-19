function board(name: string) {
  return /(?:^|_)kilocode_board(?:_reset)?$/.test(name)
}

function continuation(name: string) {
  return /(?:^|_)kilocode_continuation(?:_intent)?$/.test(name)
}

function serviceUsage(name: string) {
  return /(?:^|_)kilocode_service_usage$/.test(name)
}

function kilocode(name: string) {
  return board(name) || continuation(name) || serviceUsage(name)
}

export function file(name: string, value: string) {
  return kilocode(name) ? `// kilocode_change - new file\n${value}` : value
}

export function block(name: string | undefined, source: string, value: string) {
  return (name !== undefined && kilocode(name)) ||
    /kilo_board(?:_message)?|part_session_step_finish_idx|recall_(?:part_search|message_role)_idx|kilo_continuation_intent|kilo_service_usage/.test(source)
    ? `// kilocode_change start\n${value}\n// kilocode_change end`
    : value
}

export function line(name: string, value: string) {
  return kilocode(name) || name.endsWith("_kilocode_model_usage_index") ? `${value} // kilocode_change` : value
}
