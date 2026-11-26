variable "repository" {
  description = "Repository name, without the owner."
  type        = string
}

variable "variables" {
  description = "GitHub Actions configuration variables."
  type        = map(string)
}